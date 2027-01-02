import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ok } from '../tools-common.js';
import type { HybridflowApi } from './api.js';
import { cardGuard } from './links.js';
import { CARD_TARGET, CARD_TEST_FIELDS, IF_MATCH } from './schemas.js';

const TEST_ID = z.string().trim().min(1).describe('Test ID from board_list_tests.');

export function registerCardTestTools(server: McpServer, api: HybridflowApi) {
    server.registerTool('board_list_tests', {
        description: 'List the named tests of a Script or AI card, including each effective execution profile.',
        inputSchema: CARD_TARGET,
    }, cardGuard(async ({ handle, id }) => {
        const card = await api.getFlowNode(handle, id);
        return ok({ tests: (card.tests ?? []).map(definition => ({
            definition, containerProfile: definition.containerProfile ?? card.containerProfile ?? '',
        })), revision: card.revision });
    }));

    server.registerTool('board_put_test', {
        description: 'Create a named test, or replace its definition by test ID. Fixtures and expectations stay with the card in copies. Read board_list_tests before replacing a test.',
        inputSchema: { ...CARD_TARGET, testId: TEST_ID.optional(), ifMatch: IF_MATCH, definition: z.object(CARD_TEST_FIELDS).strict() },
    }, cardGuard(async ({ handle, id, testId, ifMatch, definition }) => {
        const card = await api.getFlowNode(handle, id);
        const tests = [...(card.tests ?? [])];
        const next = { ...definition, id: testId ?? randomUUID() };
        if (testId) {
            const index = tests.findIndex(test => test.id === testId);
            if (index === -1) throw new Error('This card has no test with that ID.');
            tests[index] = next;
        } else {
            tests.push(next);
        }
        const updated = await api.patchFlowNode(handle, id, { tests }, ifMatch ?? card.revision);
        return ok({ definition: updated.tests?.find(test => test.id === next.id), revision: updated.revision });
    }));

    server.registerTool('board_delete_test', {
        description: 'Delete one test and its single-run history. Saved campaigns retain their snapshots.',
        inputSchema: { ...CARD_TARGET, testId: TEST_ID, ifMatch: IF_MATCH },
    }, cardGuard(async ({ handle, id, testId, ifMatch }) => {
        const card = await api.getFlowNode(handle, id);
        const tests = (card.tests ?? []).filter(test => test.id !== testId);
        if (tests.length === (card.tests ?? []).length) throw new Error('This card has no test with that ID.');
        const updated = await api.patchFlowNode(handle, id, { tests }, ifMatch ?? card.revision);
        return ok({ deleted: testId, revision: updated.revision });
    }));

    server.registerTool('board_run_test', {
        description: 'Start one example on the current worker and return its attempt ID. Use board_get_test to follow it. The card’s profile applies unless overridden. Scripts and agents can make external changes using that profile.',
        inputSchema: { ...CARD_TARGET, testId: TEST_ID, ifMatch: IF_MATCH, containerProfile: z.string().optional()
            .describe('Require this effective execution profile. Use an empty string for the worker host.') },
    }, cardGuard(async ({ handle, id, testId, ifMatch, containerProfile }) =>
        ok(await api.operations.runCardTest(handle, id, testId, ifMatch, containerProfile))));

    server.registerTool('board_get_test', {
        description: 'Read a named test and its latest attempt, including staleness, observed output, differences and manual verdict.',
        inputSchema: { ...CARD_TARGET, testId: TEST_ID },
    }, cardGuard(async ({ handle, id, testId }) => ok(await api.operations.cardTest(handle, id, testId))));

    const campaignId = z.string().min(1).describe('Campaign ID from board_list_test_campaigns.');
    const selection = z.object({ campaignId, variantId: z.string().min(1) }).strict();

    server.registerTool('board_start_test_campaign', {
        description: 'Repeat saved tests with the card configuration and optional AI model or publication overrides. An optional separate published agent evaluates author criteria. The worker runs trials in the background with fresh AI conversations, independently of playback.',
        inputSchema: {
            ...CARD_TARGET, ifMatch: IF_MATCH, testIds: z.array(TEST_ID).min(1).max(40),
            repetitions: z.number().int().min(1).max(10),
            variants: z.array(z.object({
                model: z.string().trim().min(1).optional(),
                agentCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i).optional().describe('Publication commit of the card agent.'),
            }).strict()).max(7).optional(),
            evaluator: z.object({
                agentId: z.string().trim().min(1),
                harness: z.string().trim().min(1).optional(),
                profileId: z.string().trim().min(1).optional(),
            }).strict().optional(),
        },
    }, cardGuard(async ({ handle, id, ifMatch, testIds, repetitions, variants, evaluator }) =>
        ok(await api.operations.startCardTestCampaign(handle, id, { revision: ifMatch, testIds, repetitions, variants, evaluator }))));

    server.registerTool('board_list_test_campaigns', {
        description: 'List a card’s recent campaigns and single runs with progress. Pass nextBefore as before to page through history.',
        inputSchema: { ...CARD_TARGET, before: z.number().int().positive().optional() },
    }, cardGuard(async ({ handle, id, before }) => ok(await api.operations.cardTestHistory(handle, id, before))));

    server.registerTool('board_get_test_campaign', {
        description: 'Read a campaign’s saved configuration choices, progress, and attempt summaries. Follow attempt IDs to read full evidence.',
        inputSchema: { ...CARD_TARGET, campaignId },
    }, cardGuard(async ({ handle, id, campaignId }) => ok(await api.operations.cardTestCampaign(handle, id, campaignId))));

    server.registerTool('board_get_test_attempt', {
        description: 'Read one historical attempt, including the tested source, fixture, effective settings, output, timing, cost and verdicts.',
        inputSchema: { ...CARD_TARGET, attemptId: z.string().min(1) },
    }, cardGuard(async ({ handle, id, attemptId }) => ok(await api.operations.cardTestAttempt(handle, id, attemptId))));

    server.registerTool('board_compare_test_campaigns', {
        description: 'Compare two saved configurations of the same card within or across campaigns. Returns per-test regressions, success and execution error rates, response variability, and duration and cost differences. Automatic verdicts work without an evaluator.',
        inputSchema: {
            ...CARD_TARGET, baseline: selection, candidate: selection,
            verdict: z.enum(['automatic', 'manual', 'evaluator']).optional(),
        },
    }, cardGuard(async ({ handle, id, baseline, candidate, verdict }) =>
        ok(await api.operations.compareCardTests(handle, id, { baseline, candidate, verdict }))));

    server.registerTool('board_review_test', {
        description: 'Record the owner’s manual verdict on a completed attempt. Read its ID with board_get_test or board_get_test_campaign.',
        inputSchema: { ...CARD_TARGET, testId: TEST_ID, attemptId: z.string().min(1), verdict: z.enum(['passed', 'failed']), note: z.string().optional() },
    }, cardGuard(async ({ handle, id, testId, attemptId, verdict, note }) =>
        ok(await api.operations.reviewCardTest(handle, id, testId, attemptId, verdict, note))));
}
