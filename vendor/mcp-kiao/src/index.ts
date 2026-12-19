import { isEntrypoint, startServer } from './server.js';
import { registerFileTools } from './tools-files.js';

// The kiao-files MCP server: direct file access + git tools over the worker.

// Only auto-start when run as the entrypoint, so the module can also be imported in tests.
if (isEntrypoint(import.meta.url)) {
    startServer('kiao-files',
        ({ server, files }) => registerFileTools(server, files),
        ({ files }) => files.checkStore(),
    ).catch((err) => {
        process.stderr.write(`[kiao-files] fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
        process.exit(1);
    });
}
