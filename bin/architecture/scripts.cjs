// Run selected source modules before the Dashboard, reference or MCP builds. Only
// the inventory supplies source text, including the pinned (possibly archived) MCP.
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const files = {
    dashboard: [
        'vite.config.ts', 'vite-plugins/assembly.ts', 'vite-plugins/assembly-shared.mjs', 'vite-plugins/pluginBuild.mjs',
        'src/core/extensibility/assembly/pluginAssembly.ts', 'src/core/files/service/workerClient.ts',
    ],
    'plugin.hybridflow': [
        'service/HybridflowClient.ts', 'service/HybridflowClient-ctx.tsx',
        'agentic-resources/Client.ts', 'agentic-resources/Client-ctx.tsx', 'conversations/useChatConversations.ts',
    ],
    'kiao-worker': ['src/client.ts', 'src/client-error.ts', 'src/dcms-client.ts'],
    'kiao-mcp': ['src/config.ts', 'src/auth.ts', 'src/files.ts', 'src/tools-common.ts', 'src/tools-files.ts'],
};

function inputs(ctx) {
    const sources = {};
    for (const [owner, paths] of Object.entries(files)) {
        const root = ctx.model.byId.get(owner)?.root;
        if (!root) continue;
        if (owner === 'kiao-mcp' && !ctx.inventory.pins[root]) continue;
        for (const path of paths) {
            const file = join(root, path);
            if (!ctx.exists(file)) continue;
            const id = ctx.owners.get(file);
            if (!id && !path.startsWith('vite')) continue;
            sources[path] = { file, text: ctx.read(file), owner: id === 'dashboard.core' ? 'dashboard' : id };
        }
    }
    const plugins = ctx.model.elements.filter(e => e.kind === 'plugin').map(e => ({
        id: e.id.slice('plugin.'.length), dir: '/' + e.root, description: e.description,
        inventoried: ctx.owners.get(join(e.root, 'index.tsx')) === e.id,
    }));
    return { sources, plugins, probes: ctx.model.runtime.map(c => c.probe).filter(Boolean) };
}

// Keep the node process bounded even if a client starts waiting for a browser event.
function exerciseScripts(ctx, run) {
    const input = inputs(ctx);
    const needed = input.sources['src/core/extensibility/assembly/pluginAssembly.ts'] ||
        input.probes.some(name => name.startsWith('browser.') || name === 'tools.documents');
    if (!run || !needed) return {};
    try {
        const result = JSON.parse(execFileSync(process.execPath, [__filename], {
            input: JSON.stringify(input), encoding: 'utf8', timeout: 20000, env: {},
        }));
        for (const issue of result.issues) ctx.gap('probe-failed', issue.file, issue.detail);
        return result;
    } catch (error) {
        ctx.gap('probe-failed', 'bin/architecture/scripts.cjs', error.message.slice(-1000));
        return {};
    }
}

// CommonJS transpilation keeps the module boundary explicit. Mark dynamic imports
// by AST offset so a successful load cannot excuse another import on the same line.
function execute({ file, text }, modules, globals = {}) {
    const transform = context => source => {
        const visit = node => {
            if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword)
                return ts.factory.createIdentifier('__meta');
            if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
                return ts.factory.createCallExpression(ts.factory.createIdentifier('__load'), undefined,
                    [ts.factory.createNumericLiteral(node.getStart(source)), ...node.arguments.map(visit)]);
            return ts.visitEachChild(node, visit, context);
        };
        return visit(source);
    };
    const result = ts.transpileModule(text, {
        fileName: file.replace(/\.mjs$/, '.js'), reportDiagnostics: true, transformers: { before: [transform] },
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    });
    const error = result.diagnostics.find(d => d.category === ts.DiagnosticCategory.Error);
    if (error) throw new Error(file + ': ' + ts.flattenDiagnosticMessageText(error.messageText, ' '));
    const exports = {};
    runInNewContext(result.outputText, {
        exports, URL, URLSearchParams, __meta: { url: pathToFileURL('/' + file).href, env: {} },
        require(name) {
            if (!Object.hasOwn(modules, name)) throw new Error('No probe binding for ' + name + ' in ' + file);
            return modules[name];
        },
        ...globals,
    }, { filename: file });
    return exports;
}

function location(source, text) {
    const start = source.text.indexOf(text);
    if (start < 0) throw new Error('Missing ' + text + ' in ' + source.file);
    return { file: source.file, line: source.text.slice(0, start).split('\n').length };
}

module.exports = { execute, location, inputs, exerciseScripts };

if (require.main === module) {
    const { readFileSync } = require('node:fs');
    const { checkScripts } = require('./script-probes.cjs');
    checkScripts(JSON.parse(readFileSync(0, 'utf8'))).then(result => process.stdout.write(JSON.stringify(result)));
}
