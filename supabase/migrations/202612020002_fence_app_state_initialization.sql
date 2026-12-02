-- Development only until account isolation and the mandatory live scenarios are verified.
-- Apply after 202612020001 using the same trusted database owner.
BEGIN;

LOCK TABLE public.app_state IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class
        WHERE oid = 'public.app_state'::regclass AND relrowsecurity
    ) THEN
        RAISE EXCEPTION 'app_state must already have row-level security enabled';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_index AS idx
        JOIN pg_catalog.pg_attribute AS attr ON attr.attrelid = idx.indrelid AND attr.attnum = idx.indkey[0]
        WHERE idx.indrelid = 'public.app_state'::regclass AND attr.attname = 'user_id'
          AND attr.atttypid = 'uuid'::regtype
          AND idx.indisunique AND idx.indisvalid AND idx.indisready AND idx.indimmediate
          AND idx.indnkeyatts = 1 AND idx.indpred IS NULL
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.app_state'::regclass AND attname = 'state' AND atttypid = 'jsonb'::regtype
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = 'public.app_state'::regclass AND attname = 'updated_at' AND atttypid = 'timestamptz'::regtype
    ) THEN
        RAISE EXCEPTION 'app_state requires unique UUID user_id, JSONB state, and timestamptz updated_at';
    END IF;
END;
$$;

CREATE TABLE public.app_state_initialization_fences (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0)
);
ALTER TABLE public.app_state_initialization_fences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_state_initialization_fences FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public._lock_app_state_initialization(owner_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    locked_generation bigint;
BEGIN
    INSERT INTO public.app_state_initialization_fences(user_id)
    VALUES (owner_id) ON CONFLICT (user_id) DO NOTHING;

    SELECT fence.generation INTO STRICT locked_generation
      FROM public.app_state_initialization_fences AS fence
     WHERE fence.user_id = owner_id
       FOR UPDATE;
    RETURN locked_generation;
END;
$$;

CREATE FUNCTION public._app_state_has_established_records(snapshot jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT (
        snapshot #> '{preferences,onboardingCompleted}' = 'false'::jsonb
        AND COALESCE(snapshot -> 'currentMonthKey', '""'::jsonb) = '""'::jsonb
        AND snapshot -> 'transactions' = '[]'::jsonb
        AND snapshot -> 'closedMonths' = '{}'::jsonb
        AND COALESCE(snapshot -> 'history', '[]'::jsonb) = '[]'::jsonb
        AND COALESCE(snapshot -> 'reportSnapshots', '{}'::jsonb) = '{}'::jsonb
        AND COALESCE(snapshot #> '{loanConfig,duesPaid}', '0'::jsonb) = '0'::jsonb
    ) IS NOT TRUE;
$$;

ALTER TABLE public.app_state ADD COLUMN onboarding_discard_protected boolean NOT NULL DEFAULT false;

UPDATE public.app_state SET onboarding_discard_protected = true
WHERE public._app_state_has_established_records(state);

CREATE FUNCTION public._protect_app_state_onboarding_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
            RAISE EXCEPTION 'The account owning app_state cannot change' USING ERRCODE = '42501';
        END IF;
        NEW.onboarding_discard_protected := OLD.onboarding_discard_protected OR
            public._app_state_has_established_records(NEW.state);
    ELSE
        NEW.onboarding_discard_protected := public._app_state_has_established_records(NEW.state);
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_app_state_onboarding_history
BEFORE INSERT OR UPDATE ON public.app_state
FOR EACH ROW EXECUTE FUNCTION public._protect_app_state_onboarding_history();

-- Existing owner SELECT and UPDATE grants and RLS remain in force. Restrictive policies
-- also block direct mutations via inherited or column-level grants.
REVOKE INSERT, DELETE, TRUNCATE, TRIGGER ON TABLE public.app_state FROM PUBLIC, anon, authenticated;

-- The old experimental CAS function, if installed, could initialize without a generation.
DO $$
BEGIN
    IF pg_catalog.to_regprocedure('public.commit_app_state_cas(bigint,jsonb)') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.commit_app_state_cas(bigint, jsonb) FROM PUBLIC, anon, authenticated;
    END IF;
END;
$$;

CREATE POLICY require_fenced_app_state_insert ON public.app_state AS RESTRICTIVE
    FOR INSERT TO anon, authenticated WITH CHECK (false);
CREATE POLICY require_fenced_app_state_delete ON public.app_state AS RESTRICTIVE
    FOR DELETE TO anon, authenticated USING (false);

CREATE FUNCTION public.get_app_state_initialization_generation(expected_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
    owner_id uuid := auth.uid();
    locked_generation bigint;
BEGIN
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM expected_user_id THEN
        RAISE EXCEPTION 'Account does not match the authenticated session' USING ERRCODE = '42501';
    END IF;
    locked_generation := public._lock_app_state_initialization(owner_id);
    IF EXISTS (SELECT 1 FROM public.app_state AS account WHERE account.user_id = owner_id) THEN
        RETURN NULL;
    END IF;
    RETURN locked_generation::text;
END;
$$;

CREATE FUNCTION public.initialize_app_state(expected_user_id uuid, expected_generation text, initial_state jsonb)
RETURNS TABLE(user_id uuid, state jsonb, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
    owner_id uuid := auth.uid();
BEGIN
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM expected_user_id THEN
        RAISE EXCEPTION 'Account does not match the authenticated session' USING ERRCODE = '42501';
    END IF;
    IF public._lock_app_state_initialization(owner_id)::text IS DISTINCT FROM expected_generation THEN
        RAISE EXCEPTION 'Onboarding initialization was superseded by discard' USING ERRCODE = 'PT409';
    END IF;
    IF pg_catalog.jsonb_typeof(initial_state) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Initial app_state must be a JSON object' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
        INSERT INTO public.app_state AS account(user_id, state, updated_at)
        VALUES (owner_id, initial_state, pg_catalog.clock_timestamp())
        RETURNING account.user_id, account.state, account.updated_at::timestamptz;
END;
$$;

ALTER FUNCTION public.discard_onboarding_draft(uuid) RENAME TO _discard_app_state_draft_locked;
REVOKE ALL ON FUNCTION public._discard_app_state_draft_locked(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.discard_onboarding_draft(expected_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
    owner_id uuid := auth.uid();
    is_protected boolean;
    result text;
BEGIN
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM expected_user_id THEN
        RAISE EXCEPTION 'Account does not match the authenticated session' USING ERRCODE = '42501';
    END IF;
    PERFORM public._lock_app_state_initialization(owner_id);
    SELECT account.onboarding_discard_protected INTO is_protected
      FROM public.app_state AS account
     WHERE account.user_id = owner_id
       FOR UPDATE;
    IF is_protected THEN
        RETURN 'protected';
    END IF;

    result := public._discard_app_state_draft_locked(owner_id);
    IF result IN ('deleted', 'absent') THEN
        UPDATE public.app_state_initialization_fences AS fence
           SET generation = fence.generation + 1
         WHERE fence.user_id = owner_id;
    END IF;
    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public._lock_app_state_initialization(uuid),
    public._app_state_has_established_records(jsonb),
    public._protect_app_state_onboarding_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_app_state_initialization_generation(uuid),
    public.initialize_app_state(uuid, text, jsonb), public.discard_onboarding_draft(uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_state_initialization_generation(uuid),
    public.initialize_app_state(uuid, text, jsonb), public.discard_onboarding_draft(uuid)
    TO authenticated;

COMMIT;
