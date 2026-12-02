export const liveScenarios = Object.freeze({
    rls: 'database authorization and isolation',
    discard: 'onboarding discard eligibility and account survival',
    existingRace: 'conditional completion racing discard and repeat after lost acknowledgment',
    sync: 'independent-device Realtime, foreground refresh, offline recovery and conflicts',
    auth: 'persisted logout, device isolation and tabs',
    missingRace: 'discard fences an already-prepared first completed-state insert'
});

export const safeObservations = Object.freeze([
    'cross-read-filtered', 'cross-read-denied', 'cross-update-filtered', 'cross-update-denied',
    'cross-insert-filtered', 'cross-insert-denied', 'anonymous-read-filtered', 'anonymous-read-denied',
    'anonymous-write-filtered', 'anonymous-write-denied', 'direct-delete-filtered', 'direct-delete-denied', 'direct-insert-filtered', 'direct-insert-denied',
    'authenticated-reads-confirmed', 'realtime-confirmed', 'polling-confirmed', 'foreground-confirmed', 'stale-initialization-accepted',
    'rpc-unavailable', 'preflight-account-not-empty', 'fixture-cleanup-refused', 'protected-fixtures-retained'
]);
