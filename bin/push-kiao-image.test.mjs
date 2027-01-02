import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const binDir = dirname(fileURLToPath(import.meta.url));
const script = join(binDir, 'push-kiao-image.sh');
const repository = 'ghcr.io/example/kiao';
const imageId = `sha256:${'a'.repeat(64)}`;
const revision = '0123456789abcdef0123456789abcdef01234567';
const versionTag = 'git-0123456789ab-aaaaaaaaaaaa';
const inspectFormat = '{{.Id}} {{with index .Config "Labels"}}{{index . "org.opencontainers.image.revision"}}{{end}}';

function write(path, content, executable = false) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { mode: executable ? 0o755 : 0o644 });
}

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'kiao-image-push-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const mockBin = join(root, 'mock-bin');
    const log = join(root, 'docker.jsonl');
    write(join(mockBin, 'docker'), `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.KIAO_TEST_DOCKER_LOG, JSON.stringify(args) + '\\n');
const command = args.slice(0, 2).join(' ');
if (command === 'image inspect') {
    if (process.env.KIAO_TEST_MISSING_IMAGE) process.exit(1);
    console.log(process.env.KIAO_TEST_IMAGE_ID ?? '${imageId}', process.env.KIAO_TEST_REVISION ?? '${revision}');
} else if (command === 'image tag') {
    if (args.at(-1) === process.env.KIAO_TEST_FAIL_TAG) process.exit(18);
} else if (command === 'image push') {
    if (args.at(-1) === process.env.KIAO_TEST_FAIL_PUSH) process.exit(19);
} else if (command === 'image ls') {
    console.log('123MB');
} else if (args[0] !== 'build') {
    console.error('Unexpected Docker command:', args);
    process.exit(99);
}
`, true);
    return {
        root,
        mockBin,
        env: { ...process.env, PATH: `${mockBin}:${process.env.PATH}`, KIAO_TEST_DOCKER_LOG: log, KIAO_CHANNEL_SOCKET: '' },
        calls: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [],
    };
}

function run(f, args, command = script) {
    const result = spawnSync('/bin/bash', [command, ...args], {
        cwd: f.root,
        env: f.env,
        encoding: 'utf8',
        timeout: 10_000,
    });
    assert.ifError(result.error);
    return result;
}

function success(result) {
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
}

test('help succeeds without contacting Docker', (t) => {
    const f = fixture(t);
    const result = run(f, ['--help']);
    success(result);
    assert.match(result.stdout, /Usage:/);
    assert.deepEqual(f.calls(), []);
});

test('publishes a version from the image metadata before latest, outside a checkout', (t) => {
    const f = fixture(t);
    const result = run(f, ['--repository', repository]);
    success(result);
    assert.deepEqual(f.calls(), [
        ['image', 'inspect', '--format', inspectFormat, 'kiao:latest'],
        ['image', 'tag', imageId, `${repository}:${versionTag}`],
        ['image', 'tag', imageId, `${repository}:latest`],
        ['image', 'push', `${repository}:${versionTag}`],
        ['image', 'push', `${repository}:latest`],
    ]);
    assert.ok(result.stdout.includes(`${repository}:${versionTag}`));
});

test('distinguishes two builds of the same revision', (t) => {
    const f = fixture(t);
    f.env.KIAO_TEST_IMAGE_ID = `sha256:${'b'.repeat(64)}`;
    success(run(f, ['--repository', repository, '--image', 'kiao:with-tools']));
    assert.deepEqual(f.calls()[1], [
        'image', 'tag', f.env.KIAO_TEST_IMAGE_ID, `${repository}:git-0123456789ab-bbbbbbbbbbbb`,
    ]);
});

for (const label of ['', 'untrusted/tag']) {
    test(`uses the image ID alone for a missing or invalid Git label: ${JSON.stringify(label)}`, (t) => {
        const f = fixture(t);
        f.env.KIAO_TEST_REVISION = label;
        success(run(f, ['--repository', repository]));
        assert.deepEqual(f.calls().filter(args => args[1] === 'push'), [
            ['image', 'push', `${repository}:image-aaaaaaaaaaaa`],
            ['image', 'push', `${repository}:latest`],
        ]);
    });
}

test('an explicit tag replaces both defaults', (t) => {
    const f = fixture(t);
    success(run(f, ['--repository', repository, '--tag', 'preview']));
    assert.deepEqual(f.calls().slice(1), [
        ['image', 'tag', imageId, `${repository}:preview`],
        ['image', 'push', `${repository}:preview`],
    ]);
});

test('publishes several tags from one resolved custom image', (t) => {
    const f = fixture(t);
    success(run(f, ['--repository', repository, '--image', 'kiao:release', '--tag', 'v1.0.0', '--tag', 'latest']));
    assert.deepEqual(f.calls(), [
        ['image', 'inspect', '--format', inspectFormat, 'kiao:release'],
        ['image', 'tag', imageId, `${repository}:v1.0.0`],
        ['image', 'tag', imageId, `${repository}:latest`],
        ['image', 'push', `${repository}:v1.0.0`],
        ['image', 'push', `${repository}:latest`],
    ]);
});

for (const args of [
    [],
    ['--repository'],
    ['--repository', ''],
    ['--repository', '--tag', 'latest'],
    ['--repository', 'https://ghcr.io/example/kiao'],
    ['--repository', 'ghcr.io/Example/kiao'],
    ['--repository', `${repository}:latest`],
    ['--repository', repository, '--tag', 'valid', '--tag', 'invalid/tag'],
    ['--repository', repository, '--tag', 'a'.repeat(129)],
    ['--repository', repository, '--image'],
    ['--repository', repository, '--unknown'],
]) {
    test(`rejects invalid arguments before contacting Docker: ${JSON.stringify(args)}`, (t) => {
        const f = fixture(t);
        assert.equal(run(f, args).status, 1);
        assert.deepEqual(f.calls(), []);
    });
}

test('does not tag or push when the source image is unavailable', (t) => {
    const f = fixture(t);
    f.env.KIAO_TEST_MISSING_IMAGE = '1';
    const result = run(f, ['--repository', repository]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /build or load the image first/);
    assert.equal(f.calls().length, 1);
});

test('does not publish an invalid image ID returned by the engine', (t) => {
    const f = fixture(t);
    f.env.KIAO_TEST_IMAGE_ID = 'sha256:truncated';
    const result = run(f, ['--repository', repository]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid Docker image ID/);
    assert.equal(f.calls().length, 1);
});

test('does not push any tag when local tagging fails', (t) => {
    const f = fixture(t);
    f.env.KIAO_TEST_FAIL_TAG = `${repository}:latest`;
    assert.equal(run(f, ['--repository', repository, '--tag', 'v1.0.0', '--tag', 'latest']).status, 18);
    assert.ok(f.calls().every((args) => args[1] !== 'push'));
});

test('leaves latest unpublished if the version push fails', (t) => {
    const f = fixture(t);
    f.env.KIAO_TEST_FAIL_PUSH = `${repository}:${versionTag}`;
    const result = run(f, ['--repository', repository]);
    assert.equal(result.status, 19);
    assert.deepEqual(f.calls().filter((args) => args[1] === 'push'), [
        ['image', 'push', `${repository}:${versionTag}`],
    ]);
    assert.doesNotMatch(result.stdout, /Published /);
});

test('the root wrapper forwards arguments from another working directory', (t) => {
    const f = fixture(t);
    const wrapper = join(binDir, '../../bin/pub-push-kiao-image.sh');
    if (!existsSync(wrapper)) {
        t.skip('the standalone public checkout has no root wrapper');
        return;
    }
    f.env.KIAO_ALLOW_METERED = '1';
    success(run(f, ['--repository', repository, '--tag', 'v1.0.0'], wrapper));
    assert.deepEqual(f.calls().at(-1), ['image', 'push', `${repository}:v1.0.0`]);
});

test('delegates the exact GHCR tags through the profile channel', (t) => {
    const f = fixture(t);
    const log = join(f.root, 'curl.jsonl');
    f.env.KIAO_CHANNEL_SOCKET = '/tmp/profile.sock';
    f.env.KIAO_TEST_CURL_LOG = log;
    write(join(f.mockBin, 'curl'), `#!${process.execPath}
const args = process.argv.slice(2);
if (args[args.indexOf('--unix-socket') + 1] !== '/tmp/profile.sock') process.exit(1);
require('node:fs').appendFileSync(process.env.KIAO_TEST_CURL_LOG, args[args.indexOf('--data') + 1] + '\\n');
`, true);
    success(run(f, ['--repository', repository]));
    success(run(f, ['--repository', repository, '--tag', versionTag, '--tag', 'latest']));
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse), ['latest', versionTag, 'latest'].map(tag => ({
        transport: 'ghcr-push', destination: 'https://ghcr.io', resource: `/example/kiao:${tag}`, operation: 'PUSH',
    })));
    assert.deepEqual(f.calls(), []);
    assert.equal(run(f, ['--repository', repository, '--image', 'kiao:local']).status, 1);
});

test('image builds always pull the base and refresh packages on request', (t) => {
    const f = fixture(t);
    const project = join(f.root, 'project');
    const buildScript = join(project, 'bin/build-kiao-image.sh');
    write(buildScript, readFileSync(join(binDir, 'build-kiao-image.sh')));
    write(join(project, 'bin/require-build-all.sh'), readFileSync(join(binDir, 'require-build-all.sh')), true);
    write(join(project, 'bin/stage-plantuml.sh'), 'stage_pinned_plantuml() { echo fixture > "$1"; }\n');
    write(join(project, 'bin/agentic-resources.py'), readFileSync(join(binDir, 'agentic-resources.py')));
    write(join(project, 'bin/apm-runtime.py'), readFileSync(join(binDir, 'apm-runtime.py')));
    const catalogue = JSON.stringify({ schemaVersion: 2, apmVersion: '0.39.1', resources: [] });
    write(join(project, 'agentic-resources.json'), catalogue);
    write(join(project, 'dist/agentic-resources.json'), catalogue);
    execFileSync('git', ['init', '-q', project]);
    execFileSync('git', ['-C', project, 'add', 'agentic-resources.json']);
    execFileSync('git', ['-C', project, '-c', 'user.name=Kiao', '-c', 'user.email=kiao@example.com', 'commit', '--allow-empty', '-qm', 'fixture']);
    const buildRevision = execFileSync('git', ['-C', project, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    write(join(project, 'dist/kiao-build-revision'), buildRevision + '\n');
    mkdirSync(join(project, 'exchange/dashboard/node_modules'), { recursive: true });
    for (const path of [
        'reference/kiao-style/dist/index.js',
        'reference/kiao-worker/dist/index.js',
        'reference/kiao-mcp/dist/shared.js',
        'operation/worker/worker',
        'operation/hybridflow-store/hybridflow-store',
        'operation/agentic-resource-manager/agentic-resource-manager',
        'operation/worker/internal/toolbox/catalog/pub.json',
        'operation/worker/internal/toolbox/install/pi/kiao-node-check.cjs',
        'dist/kiao-mcp/dist/index.js',
        'e2e/data/files-template/example.md',
        'e2e/data/files-template/.kiao-config/dashboard.json',
        'bin/docker/kiao-image/Dockerfile',
        'bin/docker/kiao-image/docker-entrypoint.sh',
        'bin/docker/kiao-image/kiao.conf.template',
        'bin/docker/kiao-image/kiao-dev.sh',
        'bin/docker/kiao-image/apt-hint.sh',
        'bin/docker/kiao-image/apk-nudge.sh',
        'bin/docker/kiao-image/claude-container-memory.md',
    ]) write(join(project, path), 'fixture');
    write(join(project, 'bin/nx.sh'), `#!/bin/sh
set -eu
[ "$1 $2 $3" = "run dashboard:build:image --excludeTaskDependencies" ]
cd "$(dirname "$0")/../exchange/dashboard"
mkdir -p build
echo fixture > build/index.html
`, true);
    write(join(f.mockBin, 'node'), '#!/bin/sh\nmkdir -p "$3"\n', true);

    success(run(f, ['--skip-save'], buildScript));
    assert.ok(existsSync(join(project, 'dist/kiao-image/Dockerfile')));
    assert.ok(existsSync(join(project, 'dist/kiao-image/plantuml.jar')));
    assert.ok(existsSync(join(project, 'dist/kiao-image/agentic-snapshot')));
    assert.ok(!existsSync(join(project, 'dist/kiao-image/data')));
    assert.ok(!existsSync(join(project, 'agentic-resources')));
    assert.ok(!existsSync(join(project, 'dist/kiao-image.tar.gz')));
    success(run(f, ['--skip-save', '--refresh-packages'], buildScript));
    const builds = f.calls().filter(args => args[0] === 'build');
    assert.equal(builds.length, 2);
    assert.deepEqual(builds[0].slice(1, 4), ['--pull', '--platform', 'linux/amd64']);
    assert.ok(!builds[0].includes('--no-cache'));
    assert.deepEqual(builds[1].slice(1, 5), ['--pull', '--no-cache', '--platform', 'linux/amd64']);
    for (const build of builds) {
        assert.equal(build[build.indexOf('--label') + 1], `org.opencontainers.image.revision=${buildRevision}`);
    }
    assert.ok(f.calls().every((args) => args[0] !== 'save'));
});
