const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const image = 'postgres:16.16-alpine';
const database = 'KIAO_HYBRIDFLOW_STORE_TEST_DATABASE_URL';

function docker(args, env, timeout = 10000) {
    const result = spawnSync('docker', args, { env, timeout, encoding: 'utf8' });
    if (result.error || result.status !== 0) {
        // Docker diagnostics can contain credentials and host-specific paths.
        throw new Error('docker ' + args[0] + ' ' + (result.error?.code || 'failed'));
    }
    return result.stdout.trim();
}

function localDocker(env, invoke = docker) {
    const host = (!env.DOCKER_CONTEXT && env.DOCKER_HOST) ||
        invoke(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], env);
    if (!/^(unix|npipe):/.test(host)) throw new Error('requires a local Docker socket');
}

function withPostgres(work, env, test, invoke = docker) {
    const cid = join(work, 'postgres.cid');
    const password = randomBytes(16).toString('hex');
    const run = (args, timeout) => invoke(args, { ...env, POSTGRES_PASSWORD: password }, timeout);
    const prerequisite = { name: 'PostgreSQL', image };
    const testEnv = { ...env };
    delete testEnv[database];
    try {
        try {
            localDocker(env, invoke);
            const id = run(['run', '--detach', '--rm', '--cidfile', cid, '--env', 'POSTGRES_PASSWORD',
                '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data', image], 120000);
            // During initdb the entrypoint briefly starts a Unix-socket-only server.
            run(['exec', id, 'sh', '-ec', 'until pg_isready -q -h 127.0.0.1 -U postgres; do sleep 0.2; done'], 30000);
            const port = /^127\.0\.0\.1:(\d+)$/.exec(run(['port', id, '5432/tcp']))?.[1];
            if (!port) throw new Error('missing loopback port');
            testEnv[database] = 'postgres://postgres:' + password + '@127.0.0.1:' + port + '/postgres';
        } catch (error) {
            prerequisite.missing = error.message;
        }
        // A failure in the suite must never trigger a retry without its database.
        return test(testEnv, prerequisite);
    } finally {
        // Docker writes the ID before starting the container, even if startup fails.
        const id = existsSync(cid) && readFileSync(cid, 'utf8').trim();
        if (id) {
            try { run(['rm', '--force', '--volumes', id]); }
            catch (error) {
                // --rm may have removed an exited container already.
                if (run(['ps', '-aq', '--filter', 'id=' + id])) throw error;
            }
        }
    }
}

module.exports = { withPostgres, database, localDocker, docker };
