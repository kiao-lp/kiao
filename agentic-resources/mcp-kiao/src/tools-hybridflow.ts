import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { guard, ok } from './tools-common.js';
import type { HybridflowApi } from './hybridflow/api.js';

import { boardSlug, cardAddress, cardGuard, linkedBoard, linkedNode, linkedSnapshot } from './hybridflow/links.js';
import { registerOperatorTools } from './hybridflow/operator-tools.js';
import { outline } from './hybridflow/layout.js';
import { authorCards } from './hybridflow/graph.js';
import { HANDLE, CARD_TARGET, WORKFLOW_ID, AGENT_ID, GROUP_DESCRIPTION, GROUP_VALUES, GROUP_FILES, GROUP_FOLDER, GROUP_PATCH, SPOT, TYPE, CARD_FIELDS, IF_MATCH } from './hybridflow/schemas.js';
/** Register the hybridflow tools on an MCP server. */
export function registerHybridflowTools(server: McpServer, hybridflow: HybridflowApi): void {
    registerOperatorTools(server, hybridflow);
    server.registerTool('board_schema_values', {
        description: 'List JSON Schema values on non-archived boards and cards, including ids, schemas and board names.',
        inputSchema: { id: z.string().optional().describe('Read one schema by id.') },
    }, guard(async ({ id }) => ok(id ? await hybridflow.operations.schemaValue(id) : await hybridflow.listSchemaValues())));

    // ── Boards ──────────────────────────────────────────────────────────────
    server.registerTool('board_list', {
        description: 'List boards with their Hybridflow links. Use link as handle for board operations.',
        inputSchema: {
            archived: z.boolean().optional().describe('Include archived boards; default false.'),
        },
    }, guard(async ({ archived }) => ok({ boards: (await hybridflow.listBoards(archived ?? false)).boards.map(linkedBoard) })));

    server.registerTool('board_create', {
        description: 'Create a board and return its full snapshot with the new handle. Name must be free.',
        inputSchema: {
            name: z.string().describe('Unique board name.'),
            folderId: z.string().optional().describe('Classification folder id.'),
            boardFolder: GROUP_FOLDER, description: GROUP_DESCRIPTION, files: GROUP_FILES, values: GROUP_VALUES,
        },
    }, guard(async ({ name, ...fields }) => ok(linkedSnapshot(await hybridflow.createBoard(name, fields)))));

    server.registerTool('board_get', {
        description: 'Read a board snapshot with cards, workflows with saved values, revisions and cursor. Start edits here. See the hybridflow skill for design guidance.',
        inputSchema: { handle: HANDLE, view: z.enum(['outline','full']).optional().describe('outline returns compact topology, revisions and geometry. Default full.') },
    }, guard(async ({ handle, view }) => {
        const board = await hybridflow.getBoard(handle);
        return ok(view === 'outline' ? outline(board) : linkedSnapshot(board));
    }));

    server.registerTool('board_copy', {
        description: 'Export a whole board as portable Dashboard clipboard JSON, including workflows, cards and saved values.',
        inputSchema: { handle: HANDLE },
    }, guard(async ({ handle }) => ok(await hybridflow.operations.copyBoard(handle))));

    server.registerTool('board_paste', {
        description: 'Paste a board as an independent copy. Supply source for a same-store copy in one call, or clipboard for portable JSON. Returns the new board.',
        inputSchema: {
            source: HANDLE.optional(),
            clipboard: z.union([z.string().min(1), z.object({
                kind: z.literal('kiao-board'), version: z.literal(2), name: z.string(),
                workflows: z.array(z.object({ id: z.string() }).passthrough()),
                flowNodes: z.array(z.object({ id: z.string() }).passthrough()),
            }).passthrough()]).optional().describe('Complete board_copy or Dashboard clipboard as JSON text or an object.'),
            name: z.string().trim().min(1).optional().describe('New unique board name. Omit to choose a free copy name.'),
            folderId: z.string().optional().describe('Destination classification folder. Empty places the board at the top level.'),
        },
    }, guard(async ({ source, clipboard, name, folderId }) => {
        if (source && clipboard) throw new Error('Supply exactly one of source or clipboard.');
        const snapshot = source ? await hybridflow.operations.copyBoard(source) : clipboard;
        if (!snapshot) throw new Error('Supply a source board or its clipboard JSON.');
        const { board } = await hybridflow.operations.pasteBoardClipboard(snapshot, name, folderId);
        return ok({ board: linkedBoard(board) });
    }));

    server.registerTool('board_patch', {
        description: 'Edit board context, rename, archive or restore. The board ID stays stable. Use the returned link after a rename.',
        inputSchema: {
            handle: HANDLE,
            name: z.string().optional().describe('New unique name.'),
            folderId: z.string().optional().describe('Classification folder id. Empty ungroups.'),
            boardFolder: GROUP_FOLDER, ...GROUP_PATCH,
            archive: z.boolean().optional().describe('Archive or restore the board.'),
            ifMatch: IF_MATCH,
        },
    }, guard(async ({ handle, ifMatch, ...patch }) =>
        ok(linkedBoard(await hybridflow.patchBoard(handle, patch, ifMatch)))));

    server.registerTool('board_delete', {
        description: 'Permanently delete the board and its cards and workflows.',
        inputSchema: { handle: HANDLE },
    }, guard(async ({ handle }) => ok(await hybridflow.deleteBoard(handle))));

    // ── Cards ───────────────────────────────────────────────────────────────
    server.registerTool('board_add_cards', {
        description: 'Create cards in order and return their IDs and links. Read hybridflow references/cards.md for fields and references/structured-data.md for handoffs.',
        inputSchema: {
            handle: HANDLE,
            flowNodes: z.array(z.object({
                id: z.guid().optional(),
                key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/).optional().describe('Batch name. Reference as @key in links, routes or schema ids.'),
                ...CARD_FIELDS,
                type: TYPE,
            }).strict()).min(1),
            validateOnly: z.boolean().optional().describe('Run store authoring checks without creating cards.'),
            compact: z.boolean().optional().describe('Return IDs, links, revisions and batch keys.'),
        },
    }, guard(async ({ handle, flowNodes, validateOnly, compact }) => {
        const { nodes, keys } = authorCards(flowNodes);
        if (validateOnly) return ok(await hybridflow.operations.validateCards(handle, nodes));
        const slug = await boardSlug(hybridflow, handle);
        const created = await hybridflow.createFlowNodes(handle, nodes);
        const cards = created.flowNodes.map(node => linkedNode(slug, compact ? { id: node.id, revision: node.revision } : node));
        return ok({ ...created, flowNodes: cards, ...(compact || Object.keys(keys).length ? { keys } : {}) });
    }));

    server.registerTool('board_get_card', {
        description: 'Read one card, including its revision, stored output and current run claim.',
        inputSchema: CARD_TARGET,
    }, cardGuard(async ({ handle, id }) =>
        ok(linkedNode(await boardSlug(hybridflow, handle), await hybridflow.getFlowNode(handle, id)))));

    server.registerTool('board_patch_card', {
        description: 'Patch named card fields. Nested objects and arrays are replaced whole; preserve their other entries. Read first and send ifMatch. Unknown and read-only fields are refused. ' +
            'To finish the AI task you are executing, use a fenced task-status block in your final reply with done, blocked or error. The runner applies that status.',
        inputSchema: {
            ...CARD_TARGET,
            patch: z.object({
                ...CARD_FIELDS,
                clearComplexity: z.boolean().optional().describe('Clear the estimate.'),
                resetPasses: z.boolean().optional().describe('Refill the limiter counter to its maximum.'),
                clearSpot: z.boolean().optional().describe('Clear the position.'),
            }).strict().describe('Fields to change; omit unchanged fields.'),
            ifMatch: IF_MATCH,
        },
    }, cardGuard(async ({ handle, id, patch, ifMatch }) =>
        ok(linkedNode(await boardSlug(hybridflow, handle), await hybridflow.patchFlowNode(handle, id, patch, ifMatch)))));

    server.registerTool('board_delete_cards', {
        description: 'Permanently delete cards and remove incoming links. Deleted schema ids remain on task output references; repair affected tasks before Play.',
        inputSchema: {
            handle: HANDLE,
            flowNodes: z.array(z.string()).describe('Card IDs or node links on this board.'),
        },
    }, guard(async ({ handle, flowNodes }) => ok(await hybridflow.deleteFlowNodes(handle, flowNodes.map(id => cardAddress(handle, id).id)))));

    server.registerTool('board_chain_card', {
        description: 'Link cards. Empty clears outgoing links. A target adds a branch on gateways and limiters or replaces the successor of a script. See hybridflow references/chains.md.',
        inputSchema: {
            ...CARD_TARGET,
            flowNode: z.string().describe('Successor ID or node link on this board. Empty unlinks.'),
        },
    }, cardGuard(async ({ handle, id, flowNode }) =>
        ok(linkedNode(await boardSlug(hybridflow, handle),
            await hybridflow.chainFlowNode(handle, id, cardAddress(handle, flowNode).id)))));

    server.registerTool('board_card_usage', {
        description: 'Read accumulated card usage reports, token counts and known costs.',
        inputSchema: CARD_TARGET,
    }, cardGuard(async ({ handle, id }) => ok(await hybridflow.getFlowNodeUsage(handle, id))));

    // ── Workflows ───────────────────────────────────────────────────────────
    server.registerTool('workflow_create', {
        description: 'Create a workflow group and assign cards. Already-grouped cards move into it.',
        inputSchema: {
            handle: HANDLE,
            name: z.string().optional().describe('Workflow group name.'),
            workflowFolder: GROUP_FOLDER, description: GROUP_DESCRIPTION, files: GROUP_FILES, values: GROUP_VALUES,
            flowNodes: z.array(z.string()).optional().describe('Member card ids on this board.'),
        },
    }, guard(async ({ handle, ...workflow }) => ok(await hybridflow.createWorkflow(handle, workflow))));

    server.registerTool('workflow_get', {
        description: 'Read a workflow with its id, name, revision and saved workflow fields under values.',
        inputSchema: { handle: HANDLE, id: WORKFLOW_ID },
    }, guard(async ({ handle, id }) => ok(await hybridflow.getWorkflow(handle, id))));

    server.registerTool('workflow_copy', {
        description: 'Copy a workflow and all its cards as JSON for workflow_paste or Dashboard Paste. See hybridflow references/reuse/copying.md.',
        inputSchema: { handle: HANDLE, id: WORKFLOW_ID },
    }, guard(async ({ handle, id }) => ok(await hybridflow.copyWorkflow(handle, id))));

    server.registerTool('workflow_paste', {
        description: 'Create an independent workflow from clipboard JSON. The store remaps card references and returns the new workflow and cards.',
        inputSchema: {
            handle: HANDLE,
            clipboard: z.object({
                kind: z.literal('kiao-workflow'),
                version: z.literal(1),
                workflow: z.object({
                    name: z.string(),
                    description: GROUP_DESCRIPTION, values: GROUP_VALUES, files: GROUP_FILES, workflowFolder: GROUP_FOLDER,
                }).strict(),
                flowNodes: z.array(z.object({ id: z.string() }).passthrough()),
            }).strict().describe('The complete JSON object from workflow_copy or Dashboard Copy workflow as JSON.'),
            spot: SPOT.optional().describe('Preferred top-left position in canvas pixels. Omit to place below existing cards.'),
        },
    }, guard(async ({ handle, clipboard, spot }) => ok(await hybridflow.pasteWorkflow(handle, clipboard, spot))));

    server.registerTool('workflow_patch', {
        description: 'Edit the workflow name, description, values, folder or files.',
        inputSchema: {
            handle: HANDLE,
            id: WORKFLOW_ID,
            name: z.string().optional().describe('New name.'),
            workflowFolder: GROUP_FOLDER, ...GROUP_PATCH,
            ifMatch: IF_MATCH,
        },
    }, guard(async ({ handle, id, ifMatch, ...patch }) => ok(await hybridflow.patchWorkflow(handle, id, patch, ifMatch))));

    server.registerTool('workflow_delete', {
        description: 'Delete workflow groups and retain their ungrouped cards.',
        inputSchema: {
            handle: HANDLE,
            workflows: z.array(z.string()).describe('The workflow ids to remove.'),
        },
    }, guard(async ({ handle, workflows }) => ok(await hybridflow.deleteWorkflows(handle, workflows))));

    // ── Agents ──────────────────────────────────────────────────────────────
    const agentHarness = z.enum(['claude', 'codex', 'muse', 'pi', 'vibe']);
    const supportedHarnesses = z.array(agentHarness).min(1);
    // The manager accepts these fields from existing MCP clients. Execution settings belong to the task.
    const legacyAgentFields = {
        harness: agentHarness.optional().describe('Legacy single harness. Use harnesses for compatibility.'),
        profileId: z.string().optional().describe('Legacy field. Choose a profile on the task.'),
        model: z.string().optional().describe('Legacy field. Choose a model on the task.'),
        effort: z.string().optional().describe('Legacy field. Choose reasoning effort on the task.'),
    };
    server.registerTool('agent_list', {
        description: 'List installed agent repositories and latest publications. Select using the published description.',
        inputSchema: { compact: z.boolean().optional().describe('Return selection fields without standing instructions.') },
    }, guard(async ({ compact }) => {
        const result = await hybridflow.listAgents();
        if (!compact) return ok(result);
        return ok({ agents: result.agents.map(({ id, name, harness, harnesses, revision, published }) => ({
            id, name, harness: published?.harness ?? harness, harnesses: published?.harnesses ?? harnesses,
            description: published?.description, version: published?.version, revision,
        })) });
    }));

    server.registerTool('agent_create', {
        description: 'Clone an agent Git repository or create a local agent. See hybridflow references/execution/agents.md.',
        inputSchema: {
            repository: z.string().optional().describe('Git repository URL for import or initialization.'),
            importOnly: z.boolean().optional().describe('Require an existing agent in this repository.'),
            name: z.string().optional().describe('Required for a new local agent.'),
            ...legacyAgentFields,
            harnesses: supportedHarnesses.optional().describe('Harnesses that can run the agent. Defaults to all supported harnesses.'),
            instructions: z.string().optional().describe('Standing instructions sent to turns.'),
            description: z.string().optional().describe('Selection guidance; not sent to turns.'),
        },
    }, guard(async fields => ok(await hybridflow.createAgent(fields))));

    server.registerTool('agent_get', {
        description: 'Read one managed agent.',
        inputSchema: { id: AGENT_ID },
    }, guard(async ({ id }) => ok(await hybridflow.getAgent(id))));

    server.registerTool('agent_patch', {
        description: 'Edit an agent working tree. Publish configuration changes with agent_publish.',
        inputSchema: {
            id: AGENT_ID,
            patch: z.object({
                name: z.string().optional().describe('New unique name.'),
                ...legacyAgentFields,
                harnesses: supportedHarnesses.optional().describe('Replace the list of harnesses that can run the agent.'),
                instructions: z.string().optional().describe('New standing orders.'),
                description: z.string().optional().describe('Selection guidance; empty clears.'),
            }).strict().describe('The fields to change.'),
            ifMatch: IF_MATCH,
        },
    }, guard(async ({ id, patch, ifMatch }) => ok(await hybridflow.patchAgent(id, patch, ifMatch))));

    server.registerTool('agent_publish', {
        description: 'Publish an agent release. If pushConfirmation is returned, present its dependencies to the owner before retrying.',
        inputSchema: {
            id: AGENT_ID,
            ifMatch: IF_MATCH,
            bump: z.enum(['major', 'minor', 'patch']).optional().describe('Version component to increase. Defaults to patch.'),
            confirmation: z.string().optional().describe('Push confirmation token, supplied after the owner accepts the warning.'),
        },
    }, guard(async ({ id, ifMatch, confirmation, bump }) => ok(await hybridflow.publishAgent(id, ifMatch, confirmation, bump))));

    server.registerTool('agent_versions', {
        description: 'Read Git agent publications, oldest first.',
        inputSchema: { id: AGENT_ID },
    }, guard(async ({ id }) => ok(await hybridflow.agentVersions(id))));

    server.registerTool('agent_delete', {
        description: 'Inspect clone deletion risks. Pass the returned confirmation only after the owner confirms deletion; task references are retained.',
        inputSchema: { id: AGENT_ID, confirmation: z.string().optional().describe('Fingerprint of the repository state the owner confirmed.') },
    }, guard(async ({ id, confirmation }) => ok(await hybridflow.deleteAgent(id, confirmation))));

    // ── Runners ─────────────────────────────────────────────────────────────
    server.registerTool('runner_list', {
        description: 'List runner registrations and last-seen timestamps.',
        inputSchema: {},
    }, guard(async () => ok(await hybridflow.listRunners())));

    server.registerTool('runner_create', {
        description: 'Create a runner registration; this does not provision a machine.',
        inputSchema: { name: z.string().describe('Runner name.') },
    }, guard(async ({ name }) => ok(await hybridflow.createRunner({ name }))));

    server.registerTool('runner_get', {
        description: 'Read one runner registration.',
        inputSchema: { id: z.string().describe('Runner id from runner_list.') },
    }, guard(async ({ id }) => ok(await hybridflow.getRunner(id))));

    server.registerTool('runner_patch', {
        description: 'Rename a runner registration.',
        inputSchema: {
            id: z.string().describe('Runner id from runner_list.'),
            name: z.string().describe('New name.'),
            ifMatch: IF_MATCH,
        },
    }, guard(async ({ id, name, ifMatch }) => ok(await hybridflow.patchRunner(id, { name }, ifMatch))));

    server.registerTool('runner_delete', {
        description: 'Delete a runner registration; check task pins first.',
        inputSchema: { id: z.string().describe('Runner id from runner_list.') },
    }, guard(async ({ id }) => ok(await hybridflow.deleteRunner(id))));

    // ── Changes ─────────────────────────────────────────────────────────────
    server.registerTool('board_changes', {
        description: 'Read changes after a cursor; returns immediately. Continue from the returned cursor when more is true.',
        inputSchema: {
            since: z.number().int().optional().describe('Saved change cursor; omit for the beginning.'),
            board: z.string().optional().describe('Board id, not slug; omit for all boards.'),
            limit: z.number().int().optional().describe('Maximum page size.'),
        },
    }, guard(async ({ since, board, limit }) => ok(await hybridflow.getChanges(since, board, limit))));

    server.registerTool('hybridflow_schema', {
        description: 'Read the store migration ledger for deployment diagnosis.',
        inputSchema: {},
    }, guard(async () => ok(await hybridflow.getSchema())));
}
