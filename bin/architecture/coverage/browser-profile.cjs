const { createHash } = require('node:crypto');
const { existsSync, globSync, readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { gunzipSync } = require('node:zlib');
const { mergeProfiles, vitestProfile } = require('./profiles.cjs');

function ignoreNode(node, type) {
    // Vite's CommonJS interop and environment assignments are injected after
    // transpilation. Their generated locations can alias real import lines.
    if (type !== 'statement') return false;
    if (node.type === 'VariableDeclarator') {
        const init = node.init;
        const binding = init?.type === 'MemberExpression' ? init.object : init;
        if (binding?.type === 'Identifier' && binding.name.startsWith('__vite__cjsImport')) return true;
        if (init?.type === 'CallExpression' && init.arguments[0]?.name?.startsWith('__vite__cjsImport'))
            return 'ignore-this-and-nested-nodes';
    }
    const left = node.expression?.left;
    return left?.object?.type === 'MetaProperty' && left.property?.name === 'env';
}

// A skipped test may stop before requesting the page fixture. Only annotated
// attempts owe us a capture. The raw script lists stay in the job directory.
function* pageCaptures(work, cases, suite) {
    const stats = suite.captures = { total: 0, bytes: 0, empty: [], beforeClose: [] };
    const paths = new Set(globSync('*.json.gz', { cwd: work }));
    for (const [id, { name, test }] of cases) {
        for (const result of test.results) {
            if (!result.annotations?.some(a => a.type === 'coverage-page')) continue;
            const retry = result.retry;
            const path = id + '-' + retry + '.json.gz';
            const attempt = name + ' · retry ' + retry;
            if (!paths.delete(path)) {
                suite.gaps.push('Missing page capture · ' + attempt);
                continue;
            }
            let capture;
            try {
                const raw = readFileSync(join(work, path));
                stats.bytes += raw.length;
                capture = JSON.parse(gunzipSync(raw));
                if (!Array.isArray(capture.entries) ||
                    (capture.unused !== undefined && typeof capture.unused !== 'boolean') ||
                    (capture.beforeClose !== undefined && typeof capture.beforeClose !== 'boolean') ||
                    (capture.problem !== undefined && typeof capture.problem !== 'string')) throw new Error();
            } catch {
                suite.gaps.push('Unreadable page capture · ' + attempt);
                continue;
            }
            stats.total++;
            const { entries, problem, unused, beforeClose } = capture;
            if (beforeClose) stats.beforeClose.push({ scenario: name, retry, scripts: entries.length });
            if (!entries.length) {
                const reason = problem || (unused ? 'Unused blank page' : 'No application scripts after navigation or script request');
                stats.empty.push({ scenario: name, retry, reason });
                if (problem || !unused) suite.gaps.push(reason + ' · ' + attempt);
            } else if (problem) suite.gaps.push(problem + ' · ' + attempt);
            yield { entries, attempt };
        }
    }
    if (paths.size) suite.gaps.push(paths.size + ' page captures with no matching test attempt');
}

function validFunction(fn) {
    return Array.isArray(fn?.ranges) && fn.ranges.length > 0 && fn.ranges.every(range =>
        Number.isSafeInteger(range?.startOffset) && range.startOffset >= 0 &&
        Number.isSafeInteger(range.endOffset) && range.endOffset > range.startOffset &&
        Number.isSafeInteger(range.count) && range.count >= 0);
}

function browserProfile(root, work, scope, suite, cases) {
    return scriptProfiles(root, work, scope, suite, pageCaptures(work, cases, suite));
}

async function scriptProfiles(root, work, scope, suite, captures) {
    const dashboard = createRequire(join(root, 'exchange/dashboard/package.json'));
    const allowed = new Set(scope.filter(f => f.language === 'script').map(f => f.file));
    const scripts = new Map();
    let mergeScriptCovs;

    // Fold identical scripts before parsing. Workers can serve different Vite
    // cache URLs, so only combine byte-identical code at the V8 offset level.
    for (const { entries, attempt } of captures) {
        for (const entry of entries) {
            const { file, digest, functions } = entry ?? {};
            if (!allowed.has(file) || !/^[a-f0-9]{64}$/.test(digest) || !Array.isArray(functions) ||
                !functions.length || !functions.every(validFunction)) {
                suite.gaps.push('Invalid or out-of-scope script · ' + attempt);
                continue;
            }
            const key = file + '\0' + digest;
            const url = pathToFileURL(join(root, file)).href;
            const script = { scriptId: digest, functions, url };
            const previous = scripts.get(key);
            if (previous) mergeScriptCovs ??= dashboard('@bcoe/v8-coverage').mergeScriptCovs;
            scripts.set(key, { file, digest, coverage: previous ? mergeScriptCovs([previous.coverage, script]) : script });
        }
    }
    const files = new Map();
    suite.captures.sourceBytes = 0;
    for (const { file, digest, coverage } of scripts.values()) {
        const path = join(work, digest + '.js');
        const code = existsSync(path) && readFileSync(path, 'utf8');
        if (!code || createHash('sha256').update(code).digest('hex') !== digest) {
            suite.gaps.push('Missing or altered script for ' + file);
            continue;
        }
        suite.captures.sourceBytes += Buffer.byteLength(code);
        const inline = code.match(/\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([^\n]+)/);
        if (!inline && code.trim() === 'export {};') continue; // Erased type declarations.
        if (!inline) {
            suite.gaps.push('Missing inline source map for ' + file);
            continue;
        }
        let sourceMap;
        try { sourceMap = JSON.parse(Buffer.from(inline[1], 'base64')); }
        catch {
            suite.gaps.push('Unreadable inline source map for ' + file);
            continue;
        }
        const original = join(root, file);
        if (!existsSync(original) || sourceMap?.sources?.length !== 1 || !sourceMap.mappings ||
            sourceMap.sourcesContent?.[0] !== readFileSync(original, 'utf8')) {
            suite.gaps.push('Source map does not match ' + file);
            continue;
        }
        sourceMap.sources = [original];
        const { convert } = dashboard('ast-v8-to-istanbul');
        const { parseAstAsync } = dashboard('vite');
        let detail;
        try {
            const data = await convert({ code, sourceMap, coverage, ast: await parseAstAsync(code), wrapperLength: 0, ignoreNode });
            detail = vitestProfile(root, '', data).get(file);
        } catch {
            suite.gaps.push('Cannot map V8 ranges to ' + file);
            continue;
        }
        if (!detail) {
            suite.gaps.push('No source locations for ' + file);
            continue;
        }
        const prior = files.get(file);
        if (!prior) files.set(file, detail);
        else {
            const merged = mergeProfiles('script', [{ id: 'a', detail: prior }, { id: 'b', detail }]);
            if (!merged) suite.gaps.push('Incompatible browser transforms for ' + file);
            else {
                for (const points of Object.values(merged)) for (const point of points) delete point.hitBy;
                files.set(file, merged);
            }
        }
    }
    if (!files.size && scripts.size) suite.gaps.push('No usable Dashboard script profiles');
    return files;
}

module.exports = { browserProfile, pageCaptures, scriptProfiles };
