const { readFileSync } = require('node:fs');
const { relative } = require('node:path');

let analysis;
function snapshot() {
    // Nx isolates plugins from the rule process. The launcher gives both the same fresh input.
    if (!analysis) analysis = process.env.KIAO_ARCH_SNAPSHOT
        ? JSON.parse(readFileSync(process.env.KIAO_ARCH_SNAPSHOT, 'utf8'))
        : require('./collect.cjs').snapshot();
    return analysis;
}

function projects(report) {
    const result = {};
    for (const e of report.elements) {
        if (!e.root) continue;
        // The MCP sources are a symlink, its build project lives at the reference root.
        const root = e.id === 'kiao-mcp' ? 'reference' : relative(report.base, e.root);
        result[root] = {
            name: e.id, tags: ['kind:' + e.kind, 'owner:' + (e.parent || e.id)],
            metadata: { description: e.description, ...(e.parent && { container: e.parent }) },
        };
    }
    return result;
}

function dependencies(report, fileMap) {
    const indexed = new Map(Object.entries(fileMap.projectFileMap).map(([id, files]) => [id, new Set(files.map(f => f.file))]));
    const parents = new Map(report.elements.map(e => [e.id, e.parent || e.id]));
    const edges = new Map();
    function implicit(source, target) {
        edges.set(source + '>' + target, { source, target, type: 'implicit' });
    }
    for (const { from, to, type, file } of report.imports) {
        if (from === to) continue;
        const sourceFile = relative(report.base, file);
        if (indexed.get(from)?.has(sourceFile)) {
            edges.set(sourceFile + '>' + type + '>' + to, { source: from, target: to, type, sourceFile });
        } else {
            // Assembly sources and pinned Git archives are outside the Nx file map.
            implicit(from, to);
        }
        const source = parents.get(from), target = parents.get(to);
        if (source !== target && (source !== from || target !== to)) implicit(source, target);
    }
    for (const e of report.elements) if (e.kind === 'plugin') implicit(e.parent, e.id);
    return [...edges.values()];
}

module.exports = {
    name: 'kiao-architecture',
    createNodes: ['architecture.json', files => process.env.KIAO_NATIVE_TARGETS ? [] :
        files.map(file => [file, { projects: projects(snapshot()) }])],
    createDependencies: (_, context) => analysis ? dependencies(analysis, context.fileMap) : [],
    snapshot, projects, dependencies,
};
