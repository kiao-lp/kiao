const { stripVTControlCharacters } = require('node:util');

// Go reports package events as well as test and subtest events. A package with
// no test files also emits a skip. Only named cases belong in the test counts.
function goOutcomes(output, onFailure) {
    const cases = new Map();
    const failedPackages = [];
    for (const line of output.split('\n')) {
        if (!line.startsWith('{')) continue;
        const { Action, Package, Test, Output } = JSON.parse(line);
        if (!Test) {
            if (Action === 'fail') failedPackages.push(Package);
            continue;
        }
        const key = Package + ' ' + Test;
        const item = cases.get(key) ?? { name: key };
        if (Action === 'output') {
            // Keep just the skip site and message, never entire test transcripts.
            const message = Output.trim().match(/^(\S+_test\.go:\d+): (.+)$/);
            if (message) {
                item.site = message[1];
                item.reason = message[2].slice(0, 300);
            }
        }
        if (Action === 'fail') onFailure?.(key, item.site);
        if (['pass', 'fail', 'skip'].includes(Action)) item.outcome = Action;
        cases.set(key, item);
    }
    const tests = [...cases.values()];
    const result = outcomes(tests);
    // A green package may not have run a particular optional integration test.
    result.successes = tests.filter(item => item.outcome === 'pass').map(item => item.name);
    if (failedPackages.length) result.failedPackages = failedPackages;
    return result;
}

function outcomes(cases) {
    const omissions = [], failures = [], interrupted = [];
    let passed = 0;
    for (const { outcome, name, reason } of cases) {
        if (outcome === 'pass') passed++;
        else if (outcome === 'skip') omissions.push({ name, reason: reason || 'Skipped by test runner' });
        else if (outcome === 'fail') failures.push(name);
        else interrupted.push(name);
    }
    return { available: cases.length, passed, skipped: omissions.length, omissions, failures, interrupted };
}

function vitestOutcomes(results, directory, project = '') {
    const result = outcomes(results.testResults.flatMap(file => (file.assertionResults ?? []).map(item => ({
        name: item.fullName, outcome: ({ passed: 'pass', failed: 'fail', pending: 'skip', todo: 'skip', skipped: 'skip' })[item.status],
        reason: item.status === 'todo' ? 'Vitest todo' : 'Vitest skip',
    }))));
    const sourcePrefix = directory + '/';
    const reportPrefix = project ? project + '/' : '';
    for (const { name, status, message, assertionResults = [] } of results.testResults) {
        if (status !== 'failed') continue;
        if (!message && assertionResults.some(test => test.status === 'failed')) continue;
        const diagnostic = stripVTControlCharacters(message ?? '').replaceAll(sourcePrefix, reportPrefix).trim();
        (result.failedFiles ??= []).push({
            file: name.replace(sourcePrefix, reportPrefix),
            message: diagnostic.slice(0, 1200) || 'Vitest did not report a diagnostic',
        });
    }
    return result;
}

module.exports = { goOutcomes, vitestOutcomes };
