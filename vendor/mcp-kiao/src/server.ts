import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import metadata from '../package.json' with { type: 'json' };
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ErrorCode, type Result } from '@modelcontextprotocol/sdk/types.js';
import { NoAuthTokenProvider, StaticTokenProvider, type TokenProvider } from './auth.js';
import { loadConfig, type Config } from './config.js';
import { WorkerClient } from './files.js';
import { runLogged } from './logging.js';

/** Node resolves module URLs through symlinks, including the reference checkout and npm's bin links. */
export function isEntrypoint(moduleUrl: string, script = process.argv[1]): boolean {
    return !!script && (pathToFileURL(script).href === moduleUrl
        || (existsSync(script) && pathToFileURL(realpathSync(script)).href === moduleUrl));
}

interface ServerContext {
    server: McpServer;
    files: WorkerClient;
    config: Config;
    tokens: TokenProvider;
}

const MAX_DIAGNOSTIC_CHARS = 2_048;

function isToolCall(schema: unknown): boolean {
    if (schema === CallToolRequestSchema) return true;
    const shape = (schema as { shape?: { method?: { value?: unknown } } }).shape;
    return shape?.method?.value === 'tools/call';
}

// The SDK formats one line per issue. Keep the first field paths and leave tool results alone.
function summarizeValidationError(result: Result): Result {
    if (!result.isError || !Array.isArray(result.content) || result.content.length !== 1) return result;
    const [block] = result.content;
    const text = block?.text;
    if (typeof text !== 'string' || text.length <= MAX_DIAGNOSTIC_CHARS ||
        !text.startsWith(`MCP error ${ErrorCode.InvalidParams}: Input validation error:`)) return result;

    const suffix = '\n… Additional validation details omitted.';
    const end = MAX_DIAGNOSTIC_CHARS - suffix.length;
    const newline = text.lastIndexOf('\n', end);
    return { ...result, content: [{ ...block, text: text.slice(0, newline > 0 ? newline : end) + suffix }] };
}

export function createMcpServer(name: string, config: Config): McpServer {
    // Count array items and object members across the entire call before parsing any tool schema.
    const server = new McpServer({ name, version: metadata.version }, { maxToolInputElements: 4_096 });

    // The first registerTool installs tools/call. Intercept it here to include schema rejections
    // in the log and return the same diagnostics with logging enabled or disabled.
    const install = server.server.setRequestHandler.bind(server.server);
    server.server.setRequestHandler = (schema, handler) => {
        if (!isToolCall(schema)) return install(schema, handler);
        install(schema, (request, extra) => {
            const invoke = async () => summarizeValidationError(await handler(request, extra));
            return config.logDir ? runLogged(config, name, invoke, request, extra) : invoke();
        });
    };
    return server;
}

/**
 * Bootstrap shared by every entrypoint: resolve config, wire the token provider and files
 * client, let the caller register its tool family on the MCP server, then connect over stdio.
 *
 * Only the files client is built here — an entry that needs more (the higher-level
 * HybridflowApi, a client for another service) constructs it from `files`/`config`/`tokens`
 * in its `register` callback, so each server's bundle stays free of the domain trees it
 * does not serve.
 */
export async function startServer(
    name: string,
    register: (ctx: ServerContext) => void,
    diagnose?: (ctx: ServerContext) => Promise<void>,
): Promise<void> {
    const config = loadConfig();
    const tokens = tokenProvider(config);
    const files = new WorkerClient(config, tokens);

    const server = createMcpServer(name, config);
    const context = { server, files, config, tokens };
    register(context);

    if (diagnose && process.env.KIAO_MCP_DIAGNOSTIC === '1') {
        try {
            await diagnose(context);
        } catch (err) {
            throw new Error(`Internal diagnostic failed for ${name}. ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write(`[${name}] connected — worker: ${config.workerUrl} (${credentialLabel(config)})\n`);
}

/**
 * Which credential this process runs on, in order of how specific the signal is.
 *
 * A handed-over token is the narrowest statement of intent — worker spawned this process
 * for one turn and told it who it is acting as — so it wins over the debug switch. That order also
 * keeps the deployment honest on a `debug` worker, where sending the token changes nothing
 * about access but is what puts the real user in the service's log.
 *
 * Neither set is a misconfiguration, not a case to muddle through: nothing here can obtain a
 * credential on its own, so every request would go out unauthenticated and come back 401. Saying
 * so at startup names the two variables; failing later names a file operation.
 */
export function tokenProvider(config: Config): TokenProvider {
    if (config.accessToken) return new StaticTokenProvider(config.accessToken);
    if (config.noAuth) return new NoAuthTokenProvider();
    throw new Error(
        'No credential: set KIAO_MCP_ACCESS_TOKEN to the token worker minted for this turn, '
            + 'or KIAO_MCP_NO_AUTH=1 against a worker running its debug profile.',
    );
}

/** How this server authenticates, for the one line it writes to stderr on connect. That line is
 *  the only place a deployment says out loud which store it reached and as whom, and it lands in
 *  the worker log for the turn. */
const credentialLabel = (config: Config): string => (config.accessToken ? 'turn token' : 'no auth');
