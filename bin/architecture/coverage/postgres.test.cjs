const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { database, withPostgres } = require('./postgres.cjs');

function fixture(t, failure) {
    const work = mkdtempSync(join(tmpdir(), 'coverage postgres '));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const calls = [];
    const env = { [database]: 'postgres://must-not-be-used' };
    const invoke = (args, env) => {
        const [command] = args;
        calls.push(command);
        if (command === 'run') {
            assert.ok(args.includes('127.0.0.1::5432'));
            assert.ok(!args.join(' ').includes(env.POSTGRES_PASSWORD));
            writeFileSync(args[args.indexOf('--cidfile') + 1], 'own-container');
        }
        if (command === 'rm') assert.deepEqual(args, ['rm', '--force', '--volumes', 'own-container']);
        if (failure === command) throw new Error(command + ' unavailable');
        return { context: 'unix:///var/run/docker.sock', run: 'own-container', port: '127.0.0.1:41987',
            ps: 'own-container' }[command];
    };
    return { calls, run: callback => withPostgres(work, env, callback, invoke) };
}

test('runs the suite once with the private database and removes it even when tests fail', t => {
    const { calls, run } = fixture(t);
    assert.throws(() => run((env, info) => {
        assert.match(env[database], /^postgres:\/\/postgres:[0-9a-f]+@127\.0\.0\.1:41987\/postgres$/);
        assert.equal(info.missing, undefined);
        assert.ok(!JSON.stringify(info).includes(new URL(env[database]).password));
        calls.push('test');
        throw new Error('test failed');
    }), /test failed/);
    assert.deepEqual(calls, ['context', 'run', 'exec', 'port', 'test', 'rm']);
});

for (const stage of ['context', 'run', 'exec', 'port']) {
    test('reports missing PostgreSQL and still runs offline tests if docker ' + stage + ' fails', t => {
        const { calls, run } = fixture(t, stage);
        const result = run((env, info) => {
            assert.equal(env[database], undefined);
            return info.missing;
        });
        assert.equal(result, stage + ' unavailable');
        assert.equal(calls.includes('rm'), stage !== 'context');
    });
}

test('a leftover container fails the measurement', t => {
    const { run } = fixture(t, 'rm');
    assert.throws(() => run(() => {}), /rm unavailable/);
});
