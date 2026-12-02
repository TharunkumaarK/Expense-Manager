import { liveScenarios, safeObservations } from './scenarios.mjs';

export default class PrivateLiveReporter {
    expected = new Set(Object.values(liveScenarios));
    discovered = [];
    passed = new Set();

    onBegin(_config, suite) {
        this.discovered = suite.allTests().map(test => test.title);
    }

    onError() {
        console.error('FAIL live browser runner or development web server. Raw error details were omitted.');
    }

    onTestEnd(test, result) {
        const title = this.expected.has(test.title) ? test.title : 'unrecognized scenario';
        const status = result.status === 'passed' && test.expectedStatus === 'passed' ? 'PASS'
            : result.status === 'skipped' ? 'NOT EXECUTED' : 'FAIL';
        if (status === 'PASS' && this.expected.has(test.title)) this.passed.add(test.title);
        const notes = [...new Set((result.annotations || test.annotations)
            .filter(note => note.type === 'live-observation' && safeObservations.includes(note.description))
            .map(note => note.description))];
        console.log(`${status} ${title}${notes.length ? ` (${notes.join(', ')})` : ''}`);
    }

    onEnd(result) {
        const allExecuted = this.discovered.length === this.expected.size &&
            this.discovered.every(title => this.expected.has(title)) && this.passed.size === this.expected.size;
        console.log(`Live scenario audit ${this.passed.size}/${this.expected.size} required scenarios passed.`);
        if (!allExecuted || result.status !== 'passed') return { status: 'failed' };
    }
}
