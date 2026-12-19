import { isEntrypoint, startServer } from './server.js';
import { registerHybridflowTools } from './tools-hybridflow.js';
import { HybridflowApi } from './hybridflow/api.js';

// The worker authenticates authoring and runner commands with the same per-turn token.
if (isEntrypoint(import.meta.url)) {
    startServer('kiao-hybridflow',
        ({ server, files }) => registerHybridflowTools(server, new HybridflowApi(files)),
        async ({ files }) => { await new HybridflowApi(files).listBoards(); },
    ).catch((err) => {
        process.stderr.write(`[kiao-hybridflow] fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
        process.exit(1);
    });
}
