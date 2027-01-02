const { relative, join } = require('node:path');

// A Go profile repeats a block for every test binary that instrumented it.
// Its weight is the number of statements in the block, irrespective of line count.
function goProfile(modules, profile, functions = '') {
    if (!Array.isArray(modules)) modules = [modules];
    const files = new Map();
    function fileFor(name) {
        const mod = modules.find(m => name.startsWith(m.name + '/'));
        if (!mod || name.split('/').includes('..')) throw new Error('Unexpected Go coverage path: ' + name);
        const path = join(mod.root, name.slice(mod.name.length + 1));
        if (!files.has(path)) files.set(path, { blocks: new Map(), functions: [] });
        return files.get(path);
    }
    if (!profile.startsWith('mode: set\n')) throw new Error('Expected a Go set profile');
    for (const line of profile.split('\n').slice(1)) {
        if (!line) continue;
        const match = /^(.+):(\d+)\.(\d+),(\d+)\.(\d+) (\d+) ([01])$/.exec(line);
        if (!match) throw new Error('Invalid Go coverage block: ' + line);
        const [, name, start, column, end, endColumn, weight, hit] = match;
        const { blocks } = fileFor(name);
        const key = line.split(' ')[0];
        if (blocks.has(key) && blocks.get(key).weight !== +weight) throw new Error('Conflicting Go block: ' + key);
        if (!blocks.has(key) || hit === '1') blocks.set(key, {
            line: +start, column: +column, end: +end, endColumn: +endColumn, weight: +weight, hit: hit === '1',
        });
    }
    for (const line of functions.trim().split('\n')) {
        if (!line || line.startsWith('total:')) continue;
        const match = /^(.+):(\d+):\s+(\S+)\s+([\d.]+)%$/.exec(line);
        if (!match) throw new Error('Invalid Go function coverage: ' + line);
        const [, name, start, fn, percent] = match;
        fileFor(name).functions.push({ line: +start, name: fn, percent: +percent });
    }
    return new Map([...files].map(([file, data]) => [file, {
        statements: [...data.blocks.values()], functions: data.functions,
    }]));
}

// Providers assign their own counter IDs. Compare the original positions and
// weights, including repeated positions, before applying a union of hits.
function mergeProfiles(language, sources) {
    if (sources.length === 1) return sources[0].detail;
    const kinds = language === 'go' ? ['statements'] : ['statements', 'functions', 'branches'];
    const result = { functions: [] };
    for (const kind of kinds) {
        const groups = sources.map(({ id, detail }) => {
            const byLocation = new Map();
            for (const point of detail[kind]) {
                const key = JSON.stringify([point.line, point.column, point.end, point.endColumn, point.weight,
                    point.type, point.arm, point.branch, point.name]);
                const group = byLocation.get(key) ?? [];
                group.push({ id, point });
                byLocation.set(key, group);
            }
            return byLocation;
        });
        if (groups.some(group => group.size !== groups[0].size)) return undefined;
        result[kind] = [];
        for (const [key, base] of groups[0]) {
            const matches = groups.map(group => group.get(key));
            if (matches.some(items => items?.length !== base.length)) return undefined;
            // Counter order is private to the provider. If every remaining
            // candidate at a location has the same outcome, order is immaterial.
            if (matches.some(items => items.some(item => item.point.hit !== items[0].point.hit))) return undefined;
            const hitBy = matches.flatMap(items => items[0].point.hit ? [items[0].id] : []);
            for (const { point } of base) result[kind].push({ ...point, hit: !!hitBy.length, hitBy });
        }
    }
    return result;
}

function goText(mod, files) {
    const lines = ['mode: set'];
    for (const { file, detail } of files) {
        const name = mod.name + file.slice(mod.root.length);
        for (const p of detail.statements) lines.push(
            name + ':' + p.line + '.' + p.column + ',' + p.end + '.' + p.endColumn + ' ' + p.weight + ' ' + Number(p.hit));
    }
    return lines.join('\n') + '\n';
}

// Keep original source locations. Istanbul uses zero-based columns.
function point(loc) {
    return { line: loc.start.line, column: loc.start.column + 1, end: loc.end.line,
        endColumn: Number.isFinite(loc.end.column) ? loc.end.column + 1 : undefined };
}

function vitestProfile(root, project, report, workspace) {
    const files = new Map();
    for (const entry of Object.values(report)) {
        const local = relative(root, entry.path);
        const file = project === 'reference/kiao-mcp' && local.startsWith('reference/kiao-worker/src/') ? local :
            workspace && local.startsWith('../') ? relative(workspace, entry.path) : join(project, local);
        const statements = Object.entries(entry.s).map(([id, hits]) => ({
            ...point(entry.statementMap[id]), hit: hits > 0,
        }));
        const functions = Object.entries(entry.f).map(([id, hits]) => {
            const fn = entry.fnMap[id];
            return { ...point(fn.decl || fn.loc), name: fn.name, hit: hits > 0 };
        });
        const branches = Object.entries(entry.b).flatMap(([id, counts]) => {
            const branch = entry.branchMap[id];
            // An outer else and the implicit else of a nested if may share
            // their full range and arm number. Keep the enclosing decision too.
            const start = branch.loc.start;
            return counts.map((hits, index) => {
                const location = branch.locations[index];
                return { ...point(location?.start?.line ? location : branch.loc),
                    type: branch.type, branch: start.line + ':' + (start.column + 1), arm: index + 1, hit: hits > 0 };
            });
        });
        files.set(file, { statements, functions, branches });
    }
    return files;
}

function count(items) {
    let covered = 0, total = 0;
    for (const item of items) {
        const weight = item.weight ?? 1;
        total += weight;
        if (item.hit) covered += weight;
    }
    return { covered, total };
}

function counters(language, detail) {
    if (language === 'go') return { goStatements: count(detail.statements) };
    // Istanbul credits a line when any statement starting there ran.
    const lines = new Map();
    for (const item of detail.statements) lines.set(item.line, item.hit || lines.get(item.line) || false);
    return {
        jsStatements: count(detail.statements), jsFunctions: count(detail.functions),
        jsBranches: count(detail.branches), jsLines: count([...lines.values()].map(hit => ({ hit }))),
    };
}

module.exports = { goProfile, goText, vitestProfile, counters, mergeProfiles };
