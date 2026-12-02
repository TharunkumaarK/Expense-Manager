import { test } from 'node:test';
import assert from 'node:assert/strict';
import { livePrerequisite } from '../../scripts/live-integration-env.mjs';
import PrivateLiveReporter from '../integration/private-reporter.mjs';
import { liveScenarios } from '../integration/scenarios.mjs';

const designatedFixtures = {
    EM_DEV_TEST_EMAIL: 'one@example.test',
    EM_DEV_TEST_PASSWORD: 'synthetic-one',
    EM_DEV_TEST_EMAIL_SECONDARY: 'two@example.test',
    EM_DEV_TEST_PASSWORD_SECONDARY: 'synthetic-two',
    EM_DEV_ALLOW_MUTATIONS: '1'
};

test('live preflight requires two distinct disposable accounts and mutation opt-in', () => {
    assert.match(livePrerequisite({}), /EM_DEV_TEST_PASSWORD_SECONDARY/);
    assert.match(livePrerequisite({ ...designatedFixtures, EM_DEV_TEST_EMAIL_SECONDARY: ' ONE@EXAMPLE.TEST  ' }), /distinct/);
    assert.match(livePrerequisite({ ...designatedFixtures, EM_DEV_ALLOW_MUTATIONS: '0' }), /opt-in|EM_DEV_ALLOW_MUTATIONS/);
    assert.match(livePrerequisite({ ...designatedFixtures, QA_SKIP_BUILD: '1' }), /freshly compiled/);
    assert.equal(livePrerequisite(designatedFixtures), null);
});

test('live readiness rejects skipped, missing, or expected failures', t => {
    t.mock.method(console, 'log', () => {});
    const manifest = Object.values(liveScenarios);
    const run = (titles, skipLast, expectFail) => {
        const reporter = new PrivateLiveReporter();
        const tests = titles.map((title, index) => ({
            title, annotations: [], expectedStatus: expectFail && index === 0 ? 'failed' : 'passed'
        }));
        reporter.onBegin({}, { allTests: () => tests });
        for (const spec of tests) {
            const skipped = skipLast && spec.title === titles.at(-1);
            reporter.onTestEnd(spec, { status: skipped ? 'skipped' : spec.expectedStatus });
        }
        return reporter.onEnd({ status: 'passed' });
    };
    assert.equal(run(manifest.slice(1), false, false)?.status, 'failed');
    assert.equal(run(manifest, true, false)?.status, 'failed');
    assert.equal(run(manifest, false, true)?.status, 'failed');
    assert.equal(run(manifest, false, false), undefined);
});
