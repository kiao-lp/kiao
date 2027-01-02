const { execute, location } = require('./scripts.cjs');
const { vite, resolveAssembly } = require('./assembly.cjs');

const origin = 'http://dashboard';

// Execute the factory and the effect that requests the conversation registry.
// These bindings supply only the React lifecycle needed for a first call.
const react = {
    createContext: () => ({}), createElement: (_, props) => props.value, useRef: current => ({ current }),
    useMemo: fn => fn(), useEffect: fn => fn(), useState: value => [value, () => {}], useCallback: fn => fn,
};

function worker(sources, globals) {
    const errors = execute(sources['src/client-error.ts'], {});
    const dcms = execute(sources['src/dcms-client.ts'], { './client-error': errors }, globals);
    const client = execute(sources['src/client.ts'], { './client-error': errors, './dcms-client': dcms }, globals);
    const factory = execute(sources['src/core/files/service/workerClient.ts'], { 'kiao-worker': client }, globals);
    return factory.createWorkerClient();
}

function provider(sources, globals, path, name) {
    const modules = { react, '@kiao-dashboard-core': { useAuthToken: () => undefined } };
    const client = execute(sources[path + '.ts'], modules, globals);
    const local = './' + path.split('/').pop();
    const context = execute(sources[path + '-ctx.tsx'], { ...modules, [local]: client }, globals);
    return context[name]({});
}

async function documentsTool(sources, globals) {
    const config = execute(sources['src/config.ts'], {
        'node:path': require('node:path'), 'node:url': require('node:url'),
    }, { process: { env: { WORKER_URL: 'http://worker', KIAO_MCP_LOG: '0' } } }).loadConfig();
    const { NoAuthTokenProvider } = execute(sources['src/auth.ts'], {});
    const { WorkerClient } = execute(sources['src/files.ts'], {}, globals);
    const common = execute(sources['src/tools-common.ts'], { './logging.js': { recordToolError: () => {} } });
    // The registrar only constructs schemas here. Invoke the registered tool with a valid input.
    const schema = () => ({ default: schema, describe: schema, min: schema, optional: schema });
    const { registerFileTools } = execute(sources['src/tools-files.ts'], {
        './tools-common.js': common, zod: { z: { string: schema, boolean: schema, array: schema } },
    });
    const tools = new Map();
    registerFileTools({ registerTool: (name, _, handler) => tools.set(name, handler) },
        new WorkerClient(config, new NoAuthTokenProvider()));
    const response = await tools.get('files_list')({ path: '' });
    if (response.isError) throw new Error(response.content[0].text);
}

function scenarios(s) {
    const factory = 'src/core/files/service/workerClient.ts';
    return [
        {
            probe: 'browser.documents',
            sites: [[factory, 'createWorkerClient'], ['src/dcms-client.ts', 'async listFiles(']],
            run: globals => worker(s, globals).listFiles(''),
        },
        {
            probe: 'browser.boards',
            sites: [['service/HybridflowClient-ctx.tsx', 'new HybridflowClient('], ['service/HybridflowClient.ts', 'async boards(']],
            run: globals => provider(s, globals, 'service/HybridflowClient', 'HybridflowClientProvider').boards(),
        },
        {
            probe: 'browser.runner',
            sites: [['conversations/useChatConversations.ts', '.listHarnessConversations('], [factory, 'createWorkerClient'],
                ['src/client.ts', 'async listHarnessConversations(']],
            run(globals) {
                const client = worker(s, globals);
                execute(s['conversations/useChatConversations.ts'], {
                    react, 'kiao-worker': {}, '@kiao-dashboard-core': { useWorkerClient: () => client },
                    './ChatSocket-ctx': { useChatSocketContext: () => ({ onRegistry: () => {} }) },
                }, globals).useConversationRegistry();
            },
        },
        {
            probe: 'browser.agents',
            sites: [['agentic-resources/Client-ctx.tsx', 'new ResourceClient('], ['agentic-resources/Client.ts', 'async agents(']],
            run: globals => provider(s, globals, 'agentic-resources/Client', 'ResourceClientProvider').agents(),
        },
        {
            probe: 'tools.documents',
            sites: [['src/tools-files.ts', "'files_list'"], ['src/config.ts', 'export const loadConfig'], ['src/files.ts', 'listFiles(']],
            run: globals => documentsTool(s, globals),
        },
    ];
}

// Use the first matching Vite proxy entry, including its rewrite function. Keep
// the browser request, rewritten target and final upstream separately inspectable.
function request({ probe, sites }, sources, proxy, url, method) {
    const [site, ...via] = sites.map(([file, symbol]) => location(sources[file], symbol));
    const call = { ...site, probe, from: sources[sites[0][0]].owner, via };
    if (probe.startsWith('browser.')) {
        call.browser = method + ' ' + url.pathname;
        const entry = url.origin === origin && Object.entries(proxy).find(([prefix]) => url.pathname.startsWith(prefix));
        if (entry) {
            const [prefix, { target, rewrite }] = entry;
            const path = url.pathname + url.search;
            url = new URL(target.replace(/\/$/, '') + (rewrite ? rewrite(path) : path));
            via.push({ ...location(sources['vite.config.ts'], "'" + prefix + "'"), prefix });
        }
    }
    return { ...call, origin: url.origin, to: url.host, route: method + ' ' + url.pathname };
}

async function checkScripts(input) {
    const { sources } = input;
    const result = { issues: [], requests: [] };
    let config;
    try {
        config = vite(input);
        result.assembly = await resolveAssembly(input, config);
    } catch (error) {
        const path = config ? 'src/core/extensibility/assembly/pluginAssembly.ts' : 'vite.config.ts';
        result.issues.push({ file: sources[path]?.file || path, detail: error.message });
    }
    for (const scenario of scenarios(sources)) {
        if (!input.probes.includes(scenario.probe)) continue;
        if (!config && scenario.probe.startsWith('browser.')) continue;
        const calls = [];
        const fetch = async (input, init) => {
            const url = new URL(input, origin + (config?.base || '/'));
            calls.push([url, init?.method || 'GET']);
            return Response.json([]);
        };
        try {
            await scenario.run({ window: { location: { origin }, fetch }, fetch });
            // Effects can start another fetch from a promise continuation.
            await new Promise(resolve => setImmediate(resolve));
            result.requests.push(...calls.map(args => request(scenario, sources, config?.proxy, ...args)));
        } catch (error) {
            result.issues.push({ file: sources[scenario.sites[0][0]]?.file || scenario.probe, detail: error.message });
        }
    }
    return result;
}

module.exports = { checkScripts };
