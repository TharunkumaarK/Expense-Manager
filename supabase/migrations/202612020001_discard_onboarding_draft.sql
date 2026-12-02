-- Review and run in development only until live authorization is verified.
-- Requires public.app_state(user_id uuid UNIQUE, state jsonb).
BEGIN;

CREATE OR REPLACE FUNCTION public.discard_onboarding_draft(expected_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    owner_id uuid := auth.uid();
    snapshot jsonb;
BEGIN
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM expected_user_id THEN
        RAISE EXCEPTION 'Account does not match the authenticated session' USING ERRCODE = '42501';
    END IF;

    -- Re-evaluate the latest row under the same lock used for the delete.
    BEGIN
        SELECT app_state.state INTO STRICT snapshot
          FROM public.app_state
         WHERE app_state.user_id = owner_id
           FOR UPDATE;
    EXCEPTION WHEN no_data_found THEN
        RETURN 'absent';
    END;

    IF pg_catalog.jsonb_typeof(snapshot) IS DISTINCT FROM 'object' OR
        pg_catalog.jsonb_typeof(snapshot -> 'wallets') IS DISTINCT FROM 'object' THEN
        RETURN 'protected';
    END IF;

    IF (
        snapshot -> 'schemaVersion' = '3'::jsonb
        AND pg_catalog.jsonb_typeof(snapshot -> 'revision') = 'number'
        AND snapshot ->> 'revision' ~ '^[1-9][0-9]{0,14}$'
        AND COALESCE(snapshot -> 'currentMonthKey', '""'::jsonb) = '""'::jsonb
        AND snapshot #> '{preferences,onboardingCompleted}' = 'false'::jsonb
        AND snapshot #> '{preferences,draftSaved}' = 'true'::jsonb
        AND snapshot -> 'wallets' <> '{}'::jsonb
        AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_each(snapshot -> 'wallets') AS wallet
            WHERE pg_catalog.jsonb_typeof(wallet.value) IS DISTINCT FROM 'object'
                OR wallet.value ->> 'id' IS DISTINCT FROM wallet.key
                OR pg_catalog.jsonb_typeof(wallet.value -> 'balance') IS DISTINCT FROM 'number'
                OR wallet.value -> 'balance' < '0'::jsonb
        )
        AND snapshot -> 'transactions' = '[]'::jsonb
        AND snapshot -> 'closedMonths' = '{}'::jsonb
        AND COALESCE(snapshot -> 'history', '[]'::jsonb) = '[]'::jsonb
        AND COALESCE(snapshot -> 'reportSnapshots', '{}'::jsonb) = '{}'::jsonb
        AND COALESCE(snapshot #> '{loanConfig,duesPaid}', '0'::jsonb) = '0'::jsonb
        AND snapshot - ARRAY[
            'schemaVersion', 'revision', 'currentMonthKey', 'jpTotalBudget', 'inTotalBudget',
            'preferences', 'budgets', 'wallets', 'categories', 'loanConfig', 'transactions',
            'closedMonths', 'reportSnapshots', 'userProfile', 'regionalPreferences',
            'privacyPreferences', 'history', '_updatedAt',
            'jpBudgetRolloverEnabled', 'inBudgetRolloverEnabled'
        ] = '{}'::jsonb
    ) IS NOT TRUE THEN
        RETURN 'protected';
    END IF;

    DELETE FROM public.app_state
     WHERE app_state.user_id = owner_id
       AND app_state.state = snapshot;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Draft deletion could not be verified';
    END IF;
    RETURN 'deleted';
END;
$$;

REVOKE ALL ON FUNCTION public.discard_onboarding_draft(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discard_onboarding_draft(uuid) TO authenticated;

COMMIT;
