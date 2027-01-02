const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join, relative } = require('node:path');
const { definition } = require('./model.cjs');
const { runGo, goImports, typescriptImports, mobileImports } = require('./imports.cjs');
const { exerciseScripts } = require('./scripts.cjs');

function revision(root) {
    try {
        return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return null; // An unpacked distribution can still identify its exact analysis inputs.
    }
}

function exclusion(file) {
    if (/(^|\/)(__tests__|test|tests|androidTest|e2e|testdata|fixtures)(\/|$)|_test\.go$|\.(test|spec)\.[^.]+$|\/setupTests\.ts$/.test(file)) return 'test';
    if (/\.d\.[cm]?ts$/.test(file)) return 'declaration';
    if (/(^|\/)exchange\/dashboard\/\.prettierrc\.cjs$/.test(file)) return 'tooling';
    if (/\.kts$|\/(scripts|vite-plugins)\/|\/[^/]+\.config\.[cm]?[jt]s$/.test(file)) return 'tooling';
}

function collect(inventory, { probes = true } = {}) {
    const { root, sources, pinned, pins } = inventory;
    const git = revision(root);
    const gaps = [], excluded = [], routes = [], imports = [];
    const owners = new Map(), units = new Map(), fileUnits = new Map();
    const inputs = new Map();
    const digest = createHash('sha256');
    function read(file) {
        if (!inputs.has(file)) {
            const source = pinned[file] ?? readFileSync(join(root, file), 'utf8');
            inputs.set(file, source);
            digest.update(file + '\0' + source + '\0');
        }
        return inputs.get(file);
    }
    const exists = file => Object.keys(pins).some(link => file.startsWith(link + '/'))
        ? Object.hasOwn(pinned, file) : existsSync(join(root, file));
    const gap = (kind, file, detail, line) => gaps.push({ kind, file, detail, line });
    const exclude = (file, reason) => excluded.push({ file, reason });
    const model = definition(inventory, read, gap);
    const { elements, rules, runtime, assemblies } = model;
    function unit(file, id, kind) {
        const owner = owners.get(file);
        if (!units.has(id)) units.set(id, { id, owner, kind, files: [] });
        const u = units.get(id);
        if (u.owner !== owner) gap('overlap', file, id + ' also belongs to ' + u.owner);
        u.files.push(file);
        fileUnits.set(file, id);
    }
    function link(file, line, target, specifier, type = 'static') {
        imports.push({ source: fileUnits.get(file), target, file, line, specifier, type });
    }
    const requirements = [...(inventory.prerequisites || [])];
    const ctx = { model, inventory, read, exists, gap, exclude, unit, link, routes, owners, fileUnits, requirements };
    for (const file of inventory.missing) gap('missing-input', file, 'Missing inventory input');
    for (const file of sources) {
        const reason = exclusion(file);
        if (file.endsWith('/architecture_test.go')) read(file); // Probe input, excluded from production units.
        if (reason) { exclude(file, reason); continue; }
        const owner = model.owner(file);
        if (!owner) continue;
        owners.set(file, owner);
        read(file);
    }
    const files = Array.from(owners.keys());
    for (const file of inventory.modules) read(file);
    const modules = goImports(ctx, files.filter(f => f.endsWith('.go')));
    const goTarget = JSON.parse(runGo(['env', '-json', 'GOOS', 'GOARCH', 'CGO_ENABLED', 'GOVERSION'], root));
    const { requests, assembly } = exerciseScripts(ctx, probes);
    ctx.assembly = assembly;
    typescriptImports(ctx, files.filter(f => /\.[cm]?[jt]sx?$/.test(f)));
    mobileImports(ctx, files.filter(f => /\.(java|kt|dart)$/.test(f)));
    const prerequisites = requirements.map(({ kind, file, line, directory, dependency }) => {
        const from = model.owner(file);
        const to = directory ? model.owner(directory) : dependency;
        if (!model.byId.has(to)) gap('unknown-prerequisite', file, to || directory, line);
        return { kind, file, line, from, to };
    });
    for (const file of files) {
        if (!fileUnits.has(file) && !excluded.some(e => e.file === file) && !gaps.some(g => g.file === file)) {
            gap('not-analyzed', file, 'No extractor returned a unit');
        }
    }
    for (const e of elements) {
        if (e.kind === 'external') continue;
        if (![...units.values()].some(u => u.owner === e.id || model.byId.get(u.owner)?.parent === e.id)) {
            gap('empty', e.root, 'No units for ' + e.id);
        }
    }
    const calls = runtime.map(call => call.manifest ? { ...call, actions: JSON.parse(read(call.manifest)).actions } : call);
    for (const item of imports) {
        item.from = units.get(item.source)?.owner;
        item.to = units.get(item.target)?.owner;
        if (!item.from || !item.to) gap('unresolved', item.file, item.specifier, item.line);
    }
    digest.update(JSON.stringify({ pins, sources, excluded, goTarget, prerequisites }));
    for (const name of ['go-imports.go', 'imports.cjs', 'runtime.cjs', 'scripts.cjs', 'script-probes.cjs', 'assembly.cjs'])
        digest.update(name + '\0').update(readFileSync(join(__dirname, name))).update('\0');
    for (const file of ['nx.json', 'package-lock.json', 'project.json', 'reference/project.json']) read(join(inventory.layers[0], file));
    for (const e of elements) if (e.root && exists(join(e.root, 'project.json'))) read(join(e.root, 'project.json'));
    if (git !== revision(root)) throw new Error('Git revision changed during analysis. Rerun Conformance.');
    return {
        version: 1, revision: { git, inputs: digest.digest('hex'), pins }, assemblies,
        elements, rules, runtime: calls, modules, routes, requests, assemblyImports: assembly, prerequisites,
        imports: imports.filter(i => i.from && i.to),
        units: [...units.values()], coverage: {
            inventoried: sources.length, analyzed: fileUnits.size, goTarget, excluded, gaps,
            partial: files.some(f => /\.(java|kt|dart)$/.test(f)) ? ['JVM and Dart explicit directives only'] : [],
        },
    };
}

function snapshot({ tests = false } = {}) {
    const reader = (!tests && process.env.KIAO_ARCH_INVENTORY) || join(__dirname, 'inventory.py');
    const inventory = JSON.parse(execFileSync('python3', ['-B', reader],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
    const result = collect(inventory, { probes: !tests });
    if (tests) {
        // The dependency graph deliberately excludes tests. Reusing a test result
        // requires their contents, their runner configuration and the dependency locks.
        const digest = createHash('sha256').update(result.revision.inputs);
        const extra = ['testdata/hybridflow/calls.json', ...inventory.modules.map(file => file.replace(/\.mod$/, '.sum'))];
        for (const e of result.elements) {
            // A pinned package is identified by its commit. Its live checkout may be a draft.
            if (!e.root || inventory.pins[e.root]) continue;
            extra.push(join(e.root, 'package-lock.json'), join(e.root, 'tsconfig.json'));
        }
        for (const file of new Set([...inventory.sources, ...extra])) {
            const path = join(inventory.root, file);
            if (inventory.pinned[file] === undefined && !existsSync(path)) continue;
            digest.update(file + '\0').update(inventory.pinned[file] ?? readFileSync(path)).update('\0');
        }
        // The MCP export and coverage-only Vite transforms affect the measurement.
        for (const name of ['stage-mcp.py', 'references.cjs', 'source-locations.mjs'])
            digest.update(name + '\0').update(readFileSync(join(__dirname, 'coverage', name))).update('\0');
        result.testInputs = digest.digest('hex');
    }
    return { ...result, base: relative(inventory.root, join(__dirname, '../..')) };
}

if (require.main === module) writeFileSync(process.argv[2], JSON.stringify(snapshot()));
module.exports = { collect, snapshot, revision };
