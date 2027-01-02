const { cpSync, readFileSync, writeFileSync } = require('node:fs');
const { join, relative } = require('node:path');

const piSuite = 'operation/worker/pi';
const piScripts = [
    'operation/worker/internal/hybridflow-runner/harnesses/pi/kiao-bridge.ts',
    'operation/worker/internal/toolbox/install/pi/kiao-node-check.cjs',
];

function piConfig(root, cwd, dir) {
    const scripts = piScripts.map(file => relative(cwd, join(root, file)));
    const config = {
        server: { fs: { allow: [cwd, join(root, 'operation/worker')] } },
        test: { environment: 'node', globals: true,
            include: scripts.map(file => file.replace(/\.[^.]+$/, '.test.mjs')),
            coverage: { allowExternal: true, include: scripts } },
    };
    writeFileSync(dir + '.config.mjs', 'export default ' + JSON.stringify(config));
    return ['--config=' + dir + '.config.mjs'];
}

// Both Vitest projects import compiled packages. Resolve their JS entry points
// to the same TypeScript files during coverage only. Keep CSS exports intact.
const consumers = {
    'reference/kiao-worker': ['exchange/dashboard', 'reference/kiao-mcp'],
    'reference/kiao-style': ['exchange/dashboard'],
};

function referenceSources(root, cwd, id) {
    const aliases = [], include = [];
    for (const [library, suites] of Object.entries(consumers)) {
        if (!suites.includes(id)) continue;
        const original = join(root, library);
        const pkg = JSON.parse(readFileSync(join(original, 'package.json'), 'utf8'));
        let folder = original;
        if (id === 'reference/kiao-mcp') {
            // Vitest 4 only transforms never-imported TS inside its own project.
            // This project is already a disposable export of the pinned MCP.
            folder = join(cwd, library);
            cpSync(join(original, 'src'), join(folder, 'src'), { recursive: true });
            cpSync(join(original, 'tsconfig.json'), join(folder, 'tsconfig.json'));
        }
        include.push('--coverage.include=' + relative(cwd, folder) + '/src/**/*.{ts,tsx}');
        for (const [key, value] of Object.entries(pkg.exports)) {
            const entry = value.import ?? value.default;
            if (!entry?.endsWith('.js')) continue;
            const name = pkg.name + key.slice(1);
            const source = join(folder, entry.replace('./dist/', 'src/').replace(/\.js$/, '.ts'));
            aliases.push({ name, source });
        }
    }
    const alias = `const alias = ${JSON.stringify(aliases)}.map(({ name, source }) => ({
    find: new RegExp('^' + name + '$'), replacement: source,
}));`;
    return { alias, include };
}

const locations = `import { sourceLocations } from ${JSON.stringify(join(__dirname, 'source-locations.mjs'))};
original.plugins.push(sourceLocations());`;

function vitestConfig(root, cwd, id, dir) {
    if (id === piSuite) return piConfig(root, cwd, dir);
    const config = id === 'reference/kiao-mcp' ? 'vitest.config.ts' : 'vite.config.ts';
    const { alias, include } = referenceSources(root, cwd, id);
    const wrapper = dir + '.config.mjs';
    writeFileSync(wrapper, `import original from ${JSON.stringify(join(cwd, config))};
${alias}
${id === 'exchange/dashboard' ? locations : ''}
export default { ...original, test: { ...original.test, alias },
    server: { ...original.server, fs: { allow: ${JSON.stringify([cwd, join(root, 'reference')])} } } };
`);
    return ['--config=' + wrapper, '--coverage.allowExternal', ...include,
        '--coverage.include=src/**/*.{ts,tsx,js,jsx,cjs,mjs,mts,cts}'];
}

function browserConfig(root, work) {
    const cwd = join(root, 'exchange/dashboard');
    const { alias } = referenceSources(root, cwd, 'exchange/dashboard');
    // React Fast Refresh inserts extra branches and statements into served modules.
    writeFileSync(join(work, 'browser.config.mjs'), `import original from ${JSON.stringify(join(cwd, 'vite.config.ts'))};
${alias}
${locations}
export default { ...original, resolve: { ...original.resolve, alias },
    server: { ...original.server, hmr: false, fs: { allow: [...original.server.fs.allow, ${JSON.stringify(join(root, 'reference'))}] } } };
`);
}

module.exports = { piScripts, piSuite, consumers, vitestConfig, browserConfig };
