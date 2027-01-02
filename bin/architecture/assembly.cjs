const assert = require('node:assert/strict');
const { dirname, join } = require('node:path');
const ts = require('typescript');
const { execute, location } = require('./scripts.cjs');

// The inventory supplies the whole catalogue, including any external projects.
// Avoid readCatalogue's node_modules links and the developer's VITE_* environment.
function vite({ sources, plugins }) {
    const base = '/probe/';
    const process = { env: { VITE_BASE_PATH: base, VITE_BACKEND_URL: 'http://worker' } };
    const shared = execute(sources['vite-plugins/assembly-shared.mjs'], {
        'node:fs': {}, 'node:path': require('node:path'), 'node:url': require('node:url'),
    }, { process });
    const noop = () => {};
    const dependencies = {
        './assembly-shared.mjs': { ...shared, readCatalogue: () => plugins, contractAliases: () => [] },
        'node:module': { createRequire: noop }, 'node:fs/promises': {},
        'node:path': require('node:path'), 'node:url': require('node:url'),
        vite: { searchForWorkspaceRoot: dir => dir, esmExternalRequirePlugin: noop },
        '@vitejs/plugin-react': noop, 'vite-tsconfig-paths': noop, 'vite-plugin-svgr': noop,
    };
    const assembly = execute(sources['vite-plugins/assembly.ts'], dependencies);
    const { pluginBuildConfig } = execute(sources['vite-plugins/pluginBuild.mjs'], dependencies);
    const config = sources['vite.config.ts'];
    const { default: options } = execute(config, {
        ...dependencies, './vite-plugins/assembly.ts': assembly,
        './vite-plugins/assembly-shared.mjs': { droppedTestGlobs: () => [], droppedTestExcludes: () => [] },
        './vite-plugins/mermaid-label-wrapping.ts': { mermaidLabelWrapping: noop },
        'vite-plugin-pwa': { VitePWA: noop }, 'vitest/config': { defineConfig: value => value, configDefaults: { exclude: [] } },
    }, { process });
    return {
        plugin: options.plugins.find(p => p?.name === 'kiao:assembly'), id: shared.ASSEMBLY_ID,
        base: options.base, root: dirname('/' + config.file), outDir: options.build.outDir, pluginBuildConfig,
        proxy: options.server.proxy,
    };
}

async function resolveAssembly({ sources, plugins }, config) {
    const { plugin, id, base, root, outDir, pluginBuildConfig } = config;
    const loader = sources['src/core/extensibility/assembly/pluginAssembly.ts'];
    const provider = sources['vite-plugins/assembly.ts'];
    const builder = sources['vite-plugins/pluginBuild.mjs'];
    const entries = plugins.map(p => {
        assert.ok(p.inventoried, 'No inventoried entry for ' + p.id);
        return { id: p.id, entry: join(p.dir, 'index.tsx').slice(1) };
    });
    assert.ok(entries.length, 'Empty assembly');
    const source = ts.createSourceFile(loader.file, loader.text, ts.ScriptTarget.Latest);
    const imports = source.statements.filter(s => ts.isImportDeclaration(s) && s.moduleSpecifier.text === id);
    assert.equal(imports.length, 1, 'Expected one import of ' + id);
    const offset = imports[0].moduleSpecifier.getStart(source);
    const result = {
        virtual: { file: loader.file, line: source.getLineAndCharacterOfPosition(offset).line + 1, offset, specifier: id },
        provider: location(provider, 'resolveId('), builder: location(builder, 'pluginBuildConfig'), base, entries,
    };
    for (const command of ['serve', 'build']) {
        plugin.config({}, { command });
        const resolved = plugin.resolveId(id);
        assert.ok(resolved, 'Vite did not resolve ' + id);
        const code = plugin.load(resolved);
        const loads = [];
        // The requested URL and source site are the evidence. No bundle or source is executed.
        const capture = mode => async (offset, url) => {
            loads.push({ mode, offset, url });
            return { plugin: {} };
        };
        const virtual = execute({ file: id + '.js', text: code }, {}, { __load: capture('serve') });
        assert.deepEqual(Object.keys(virtual.SOURCES).sort(), command === 'serve' ? entries.map(e => e.id).sort() : []);
        const { loadPluginAssembly, pluginCatalogue } = execute(loader, { [id]: virtual }, {
            __load: capture('build'), __meta: { env: { BASE_URL: base } }, document: { querySelector: () => true },
        });
        assert.deepEqual(Array.from(pluginCatalogue, entry => entry.id), entries.map(e => e.id));
        let unknown = 'unknown';
        while (entries.some(e => e.id === unknown)) unknown += '-plugin';
        const skipped = await loadPluginAssembly([unknown]);
        assert.ok(!loads.length && skipped.missing.includes(unknown), 'Unknown plugin reached the loader');
        for (const [i, entry] of entries.entries()) {
            const loaded = await loadPluginAssembly([entry.id]);
            assert.ok(loaded.plugins.length === 1 && loads.length === 1, 'Expected one import for ' + entry.id);
            const { mode, offset, url } = loads.pop();
            assert.equal(mode, command, 'Unexpected import site for ' + entry.id);
            if (command === 'serve') {
                const path = '/' + entry.entry;
                const expected = path.startsWith(root + '/src/plugins/') ? path.slice(root.length) : '/@fs' + path;
                assert.equal(url, expected, 'Unexpected source for ' + entry.id + ': ' + url);
                entry.source = url;
            } else {
                const { build } = pluginBuildConfig(plugins[i], { base, root });
                const { input, output } = build.rolldownOptions;
                assert.equal(input, '/' + entry.entry);
                const bundle = join(build.outDir, output.entryFileNames);
                assert.ok(bundle.startsWith(outDir + '/'), 'Bundle outside the Dashboard output');
                assert.equal(url, base + bundle.slice(outDir.length + 1), 'Unexpected bundle for ' + entry.id + ': ' + url);
                entry.bundle = url;
                if (!result.dynamic) result.dynamic = {
                    file: loader.file, line: source.getLineAndCharacterOfPosition(offset).line + 1, offset,
                };
                assert.equal(offset, result.dynamic.offset, 'Multiple bundle import sites');
            }
        }
    }
    return result;
}

module.exports = { vite, resolveAssembly };
