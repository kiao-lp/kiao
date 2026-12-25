import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('shows the initial assertion for both failed and recovered tests in a nested suite', t => {
    const dir = mkdtempSync(join(tmpdir(), 'playwright-summary-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'results.json');
    const spec = (title, status, results) => ({
        title, line: 12, ok: status !== 'unexpected', tests: [{ status, expectedStatus: 'passed', results }],
    });
    const timeout = { status: 'timedOut', errors: [
        { message: 'Test timed out' },
        { message: 'waiting for the profile', location: { file: '/work/chat.spec.ts', line: 25, column: 9 } },
    ] };
    const retry = { status: 'failed', error: { message: 'different retry error' } };
    const passed = { status: 'passed' };
    const specs = [
        spec('profile', 'unexpected', [timeout, retry, retry]),
        spec('folder', 'flaky', [{ status: 'failed', error: { message: '\x1b[31mExpected open\x1b[0m' } }, passed]),
        spec('ordinary pass', 'expected', [passed]),
    ];
    writeFileSync(file, JSON.stringify({
        stats: { expected: 1, unexpected: 1, flaky: 1, skipped: 0 },
        suites: [{ file: 'dashboard/chat.spec.ts', suites: [{ specs }] }],
    }));
    const output = execFileSync(process.execPath, [join(import.meta.dirname, 'summarise-run.mjs'), file], { encoding: 'utf8' });
    assert.match(output, /1 passed, 1 failed, 1 flaky, 0 skipped/);
    assert.match(output, /FAILED dashboard\/chat.spec.ts:12 > profile +\[timedOut → failed → failed\]/);
    assert.match(output, /chat.spec.ts:25:9\s+Test timed out\s+waiting for the profile/);
    assert.match(output, /FLAKY .*folder +\[failed → passed\]\s+Expected open/);
    assert.doesNotMatch(output, /different retry error|ordinary pass|\x1b/);
});
