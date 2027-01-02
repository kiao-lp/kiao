import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { HybridflowApi } from './api.js';
import { guard, ok } from '../tools-common.js';
import { cardGuard } from './links.js';
import { CARD_TARGET, GROUP_VALUES, HANDLE, SIZE, SPOT, STATUS, TYPE } from './schemas.js';
import { instantiate } from './instantiate.js';
import { arrange } from './layout.js';
import { registerCardTestTools } from './card-test-tools.js';

const ID = z.string().trim().min(1);
const LIMIT = z.number().int().min(1).max(100).optional();
const OFFSET = z.number().int().nonnegative().optional();
const GEOMETRY_SCOPE = {
    workflow: ID.optional(),
    cards: z.array(ID).optional(),
    measuredHeights: z.record(z.string(), z.number().int().positive().max(2_147_483_647)).optional()
        .describe('Rendered canvas heights at current widths, keyed by card ID.'),
};
const ANSWER = z.union([
    z.string(),
    z
        .object({
            type: z.string(),
            value: z.string(),
            object: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        })
        .strict(),
]);

export function registerOperatorTools(server: McpServer, api: HybridflowApi) {
    registerCardTestTools(server, api);
    server.registerTool(
        'hybridflow_search',
        {
            description:
                'Find boards, workflows and cards by name, id, board or workflow description, or card text. Board and card hits include Hybridflow links. Filter by board, type, status or exact tag. Follow nextOffset.',
            inputSchema: {
                query: z.string().optional(),
                kind: z.enum(['board', 'workflow', 'card']).optional(),
                board: HANDLE.optional(),
                type: TYPE.optional(),
                status: STATUS.optional(),
                tag: z.string().optional(),
                archived: z.boolean().optional(),
                limit: LIMIT,
                offset: OFFSET,
            },
        },
        guard(async (args) => ok(await api.operations.search(args))),
    );

    server.registerTool(
        'board_folders',
        {
            description:
                'List, create, rename or delete classification folders. Use board_patch.folderId to file a board.',
            inputSchema: {
                action: z.enum(['list', 'create', 'rename', 'delete']),
                id: ID.optional(),
                name: ID.optional(),
            },
        },
        guard(async ({ action, id, name }) => ok(await api.operations.folders(action, id, name))),
    );

    server.registerTool(
        'board_instantiate',
        {
            description:
                'Instantiate a source board (new name), workflow, selected cards or reachable chain. Preview discovers variables and per-field optional sections. See references/reuse/templates.md.',
            inputSchema: {
                source: HANDLE,
                workflow: ID.optional(),
                cards: z.array(ID).nonempty().optional(),
                chain: ID.optional(),
                destination: HANDLE.optional().describe(
                    'Existing board for a workflow or cards. Defaults to source.',
                ),
                destinationWorkflow: ID.optional(),
                name: ID.optional(),
                setValues: GROUP_VALUES,
                spot: SPOT.optional(),
                answers: z.record(z.string(), ANSWER).optional(),
                sections: z.record(z.string(), z.array(ID)).optional(),
                preview: z.boolean().optional(),
                includeRendered: z.boolean().optional().describe('Include filled template text in a preview.'),
                ifSource: ID.optional().describe('Fingerprint returned by preview.'),
            },
        },
        guard(async (args) => ok(await instantiate(api, args))),
    );

    server.registerTool(
        'board_geometry',
        {
            description:
                'Measure card rectangles, height sources, workflow frames, overlaps and space between cards. Compare proposed sizes and positions without writing. Scope by cards, workflow or the whole live board.',
            inputSchema: {
                handle: HANDLE,
                ...GEOMETRY_SCOPE,
                proposed: z.record(z.string(), SPOT).optional().describe('Preview positions by card ID.'),
                proposedSizes: z.record(z.string(), SIZE).optional().describe('Preview replacement sizes by card ID.'),
            },
        },
        guard(async ({ handle, ...request }) => ok(await api.operations.geometry(handle, request))),
    );

    server.registerTool(
        'board_layout',
        {
            description:
                'Place cards using their effective dimensions and edge-to-edge gaps. Default lanes run left to right. Serpentine follows one path from the top right. Plan returns revisioned moves. Apply accepts reviewed moves with optional sizes atomically.',
            inputSchema: {
                action: z.enum(['plan', 'apply']),
                handle: HANDLE,
                ...GEOMETRY_SCOPE,
                mode: z.enum(['lanes', 'serpentine']).optional(),
                origin: SPOT.optional(),
                columns: z.number().int().positive().optional(),
                columnGap: z.number().int().nonnegative().max(2_147_483_647).optional(),
                rowGap: z.number().int().nonnegative().max(2_147_483_647).optional(),
                moves: z
                    .array(
                        z
                            .object({
                                id: ID,
                                ifMatch: z.number().int().positive(),
                                spot: SPOT,
                                size: SIZE.optional(),
                            })
                            .strict(),
                    )
                    .optional(),
            },
        },
        guard(async ({ action, handle, workflow, moves, mode, ...options }) => {
            if (moves) {
                if (action !== 'apply' || workflow || Object.keys(options).length)
                    throw new Error('Use explicit moves with apply and no planning options.');
                return ok(moves.length ? await api.operations.place(handle, moves) : { placed: 0 });
            }
            let plan;
            if (mode === 'serpentine') {
                plan = await api.operations.planSerpentine(handle, { workflow, ...options });
            } else {
                const { cards, origin, columns, columnGap, rowGap, measuredHeights } = options;
                if (cards || origin || columns !== undefined)
                    throw new Error('Card selection, origin and column count require serpentine mode.');
                const [board, { before }] = await Promise.all([
                    api.getBoard(handle), api.operations.geometry(handle, { measuredHeights }),
                ]);
                plan = { moves: arrange(board, before, workflow, columnGap, rowGap), estimatedCards: before.estimatedCards };
            }
            if (action === 'plan') return ok(plan);
            return ok(plan.moves.length ? await api.operations.place(handle, plan.moves) : { placed: 0 });
        }),
    );

    server.registerTool(
        'board_check_card',
        {
            description:
                'Check runner configuration without playing. Compile CEL routes, render requested texts against nested context, optionally select a route with sample input.',
            inputSchema: {
                ...CARD_TARGET,
                text: z.array(z.string()).optional(),
                input: z.unknown().optional(),
                output: z.unknown().optional().describe('Sample to validate against the task output schema.'),
                evaluateRoutes: z.boolean().optional().describe('Select an exclusive gateway route using sample input.'),
            },
        },
        cardGuard(async ({ handle, id, ...request }) => ok(await api.operations.checkCard(handle, id, request))),
    );

    server.registerTool(
        'board_submit_human',
        {
            description:
                'Save a supplied response to a Human or Hybrid task, validating its output schema. Returns the successor for explicit handoff.',
            inputSchema: {
                ...CARD_TARGET,
                output: z.unknown(),
                ifMatch: z.number().int().positive().optional(),
            },
        },
        cardGuard(async ({ handle, id, output, ifMatch }) =>
            ok(await api.operations.submitHuman(handle, id, output, ifMatch)),
        ),
    );

    server.registerTool(
        'runner_options',
        {
            description:
                'Read the models, efforts, permissions and profiles offered by this worker, optionally for one harness.',
            inputSchema: { harness: ID.optional() },
        },
        guard(async ({ harness }) => ok(await api.operations.runnerOptions(harness))),
    );

    server.registerTool(
        'run_start',
        {
            description:
                'Play a chain from this worker. Each card selects its runner or keeps the current worker. Keep the returned id for inspection and control. predecessorId identifies a completed arrival, including at an exclusive join.',
            inputSchema: { ...CARD_TARGET, name: ID.optional(), predecessorId: ID.optional() },
        },
        cardGuard(async ({ handle, id, name, predecessorId }) => {
            const { run } = await api.operations.start(handle, id, name, predecessorId);
            if (!run) return ok({ run: null });
            const { flowNodes, ...summary } = run;
            return ok({ run: summary });
        }),
    );

    server.registerTool(
        'run_inspect',
        {
            description:
                'Get a run with its current runnerId, played, current and upcoming cards and ending, or list compact summaries newest first. active includes suspended runs.',
            inputSchema: {
                id: ID.optional(),
                board: z.string().optional().describe('Exact path from the run.'),
                active: z.boolean().optional(),
                limit: LIMIT,
                offset: OFFSET,
            },
        },
        guard(async ({ id, board, active, limit = 25, offset = 0 }) => {
            const { runs } = await api.operations.runs();
            if (id) {
                const run = runs.find((r) => r.id === id);
                if (!run) throw new Error(`Unknown run ${id} on this worker.`);
                return ok(run);
            }
            const matching = runs
                .filter(
                    (r) =>
                        (!board || board === r.path) && (active === undefined || active === (r.state !== 'ended')),
                )
                .reverse();
            const next = offset + limit;
            return ok({
                runs: matching.slice(offset, next).map(({ flowNodes, ...summary }) => summary),
                nextOffset: next < matching.length ? next : undefined,
            });
        }),
    );

    server.registerTool(
        'run_script_logs',
        {
            description:
                'Use the original run id to read script results, runner ids, exit codes, stdout and stderr across workers.',
            inputSchema: { id: ID.describe('Run id from run_start or run_inspect.') },
        },
        guard(async ({ id }) => ok(await api.operations.scriptLogs(id))),
    );

    server.registerTool(
        'run_control',
        {
            description:
                'Stop after the current turn or cancel a running script. Resume a suspended run, restart an ended run or forget it. Resume starts a turn by default.',
            inputSchema: {
                id: ID,
                action: z.enum(['stop', 'resume', 'restart', 'forget']),
                startTurn: z.boolean().optional(),
            },
        },
        guard(async ({ action, id, startTurn }) => ok(await api.operations.actOnRun(action, id, startTurn))),
    );

    server.registerTool(
        'board_card_executions',
        {
            description:
                'List execution provenance newest first. Include detail for the full agent configurations on this page.',
            inputSchema: {
                ...CARD_TARGET,
                limit: LIMIT,
                offset: OFFSET,
                detail: z.boolean().optional(),
            },
        },
        cardGuard(async ({ handle, id, offset = 0, limit = 25, detail }) =>
            ok(await api.operations.executions(handle, id, offset, limit, detail)),
        ),
    );
}
