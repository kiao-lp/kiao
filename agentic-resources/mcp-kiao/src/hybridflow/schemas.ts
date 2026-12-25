import { z } from 'zod';

import { parseHybridflowLink } from 'kiao-worker/utils';

export const HANDLE = z.string().trim().min(1).transform((value, ctx) => {
    if (!value.startsWith('/')) return value;
    const target = parseHybridflowLink(value);
    if (target && !target.flowNodeId) return target.board;
    ctx.addIssue({ code: 'custom', message: 'Expected a Hybridflow board link.' });
    return z.NEVER;
}).describe('Board slug, ID or Hybridflow board link from board_list or hybridflow_search.');
export const CARD_TARGET = {
    handle: HANDLE.optional().describe('Board slug, ID or board link. Omit when id is a Hybridflow node link.'),
    id: z.string().trim().min(1).describe('Hybridflow node link, or a card ID with handle.'),
};
export const WORKFLOW_ID = z.string().describe('Workflow id from board_get.');
export const AGENT_ID = z.string().describe('Managed agent id from agent_list.');

export const GROUP_DESCRIPTION = z.string().optional().describe('Short description used to find this board or workflow.');
// Keep every JSON key, including "__proto__", when round-tripping a clipboard.
export const GROUP_VALUES = z
    .unknown()
    .refine((value): value is Record<string, unknown> =>
        value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object.')
    .meta({ type: 'object' })
    .optional()
    .describe('Shared JSON values keyed by field name. id and name are read-only.');
export const GROUP_FILES = z
    .array(z.string())
    .optional()
    .describe('DCMS links to seed a new folder. Whole replacement.');
export const GROUP_FOLDER = z
    .string()
    .optional()
    .describe('Destination DCMS link or context expression. Empty clears.');
export const GROUP_PATCH = {
    description: GROUP_DESCRIPTION,
    setValues: GROUP_VALUES,
    removeValues: z.array(z.string()).optional().describe('Top-level value keys to remove.'),
    files: GROUP_FILES,
};

export const TYPE = z
    .enum([
        'human',
        'ai',
        'system-script',
        'start',
        'shutdown',
        'scheduler',
        'harness-usage',
        'bitbucket-pr-status',
        'bitbucket-commit-status',
        'gateway',
        'exclusive-gateway',
        'limiter',
        'note',
        'value',
        'role',
    ])
    .describe('Card type. See hybridflow references/cards.md.');
const VALUE_REFERENCE = z
    .string()
    .regex(
        /\{\{\s*(?:(?:input|board|workflow|context)(?:\.[^{}\s]+)?|boardFolder|workflowFolder|role\.[A-Za-z0-9_-]+)\s*\}\}/,
    );
const NOTE = z.string().describe('Note card Markdown. Use {{context.field}} or {{role.ID}}.');
const VALUE = z.unknown().describe('Value card JSON payload.');
const VALUE_TYPE = z.string().describe('Value type: empty, "json-schema", or a same-board schema value id.');
const ROLE_ID = z
    .string()
    .describe('Board-local Role ID for {{role.ID}}. Letters A–Z, digits, underscores and hyphens. Empty clears.');
const PEOPLE = z
    .array(z.string())
    .describe('People on a Role card, one plain-text line per entry. Whole replacement.');
const OUTPUT_TYPE = z
    .string()
    .describe(
        'Task schema id from board_schema_values; empty removes the schema. See hybridflow references/structured-data.md.',
    );
const TAGS = z.array(z.string()).describe('Tag words; whole replacement.');
const BODY = z
    .string()
    .describe(
        'Task description. Use {{context.field}} to read shared values and currentWorkflow.field fences to stage assignments. See hybridflow references/structured-data.md.',
    );
const CRITERIA = z
    .array(
        z
            .object({
                id: z.string().optional().describe('Criterion id; minted if omitted.'),
                text: z.string().describe('Success criterion.'),
            })
            .strict(),
    )
    .describe('Success criteria; whole replacement.');
const COMPLEXITY = z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(8), z.literal(13), z.literal(21)])
    .describe('Optional work estimate.');
const SETTINGS = z
    .object({
        agent: z.string().optional().describe('Managed agent id from agent_list.'),
        effort: z.string().optional().describe('Effort supported by the selected harness.'),
        permission: z.string().optional().describe('Permission mode supported by the selected harness.'),
        folder: z
            .string()
            .optional()
            .describe('Store-root folder link or value reference such as {{input.folder}}.'),
        runner: z.string().optional().describe('Optional runner id from runner_list.'),
        extra: z.record(z.string(), z.string()).optional().describe('Preserved extension settings.'),
    })
    .strict()
    .describe('Execution settings; whole replacement, including runner and extra.');
const AT = z
    .string()
    .describe('Scheduler local YYYY-MM-DDTHH:mm or value reference. Alternative to duration. Empty clears.');
const DURATION = z
    .string()
    .describe('Scheduler positive h/m/s/ms wait or value reference. Alternative to at. Empty clears.');
const HARNESS_USAGE = z
    .object({
        harness: z.string().trim().min(1).optional(),
        windowMinutes: z.number().int().positive().optional(),
        operator: z.enum(['>=', '<=']).optional(),
        percent: z.number().int().min(0).max(100).optional(),
    })
    .strict()
    .describe('Harness usage event. Replace the whole condition. All four fields are needed to play. Compare percent used for a limit offered by this harness.');
const PULL_REQUEST_ID = z
    .string()
    .describe('Bitbucket PR number, workspace/repository#number or value reference. Empty clears.');
const PULL_REQUEST_STATUS = z
    .union([z.enum(['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED', '']), VALUE_REFERENCE])
    .describe('Bitbucket pull request status to wait for, or value reference. Empty clears.');
const COMMIT_ID = z
    .string()
    .describe('Bitbucket Git hash, workspace/repository@hash or value reference. Empty clears.');
const COMMIT_STATUS = z
    .union([z.enum(['INPROGRESS', 'SUCCESSFUL', 'FAILED', 'STOPPED', '']), VALUE_REFERENCE])
    .describe('Bitbucket commit build status to wait for, or value reference. Empty clears.');
const MAX_PASSES = z
    .number()
    .int()
    .min(0)
    .max(2_147_483_647)
    .describe('Number of first-branch passes for a limiter. Changing it refills the counter.');
export const SPOT = z
    .object({
        x: z.number().int().min(0).max(2147483647).describe('Canvas x in pixels.'),
        y: z.number().int().min(0).max(2147483647).describe('Canvas y in pixels.'),
    })
    .strict()
    .describe('Position; omit for editor placement.');
export const SIZE = z
    .object({
        w: z.number().int().positive().max(2147483647),
        h: z.number().int().nonnegative().max(2147483647).optional(),
    })
    .strict()
    .describe('Whole card size in canvas pixels. Set w to fit visible content. Omit h or use 0 for natural height; a positive h fixes the height.');
export const STATUS = z
    .enum(['draft', 'ready', 'todo', 'blocked', 'running', 'waiting-refresh', 'interrupted', 'done', 'error'])
    .describe('Work state; ready offers Play. Never manufacture running or waiting-refresh.');
const ON_SUCCESS = z
    .object({
        flowNode: z.string().optional().describe('Single successor card id; empty unlinks.'),
        flowNodes: z
            .array(z.string())
            .optional()
            .describe('Ordered successor ids for gateways and limiters, or at most one id for a script.'),
        mode: z.enum(['end', 'continue']).optional().describe('AI conversation handover; default end.'),
        compact: z.boolean().optional().describe('Compact the AI conversation after success.'),
    })
    .strict()
    .describe('Whole replacement; preserve other options. See hybridflow references/chains.md.');
const ROUTES = z
    .array(
        z
            .object({
                condition: z
                    .string()
                    .describe(
                        'Exclusive gateway CEL condition or script exit code as a decimal string from 0 to 255.',
                    ),
                flowNode: z.string().describe('Successor card id from onSuccess.flowNodes.'),
            })
            .strict(),
    )
    .describe('Replaces all routes. Exclusive gateways take the first true condition. Scripts match the exit code.');
export const IF_MATCH = z
    .number()
    .int()
    .optional()
    .describe('Revision from the read; send for derived writes. On 409, read again.');
// Shared writable fields keep creation and partial patches in sync. Read-only runtime
// fields stay outside this strict shape; creation separately requires an explicit type.
export const CARD_FIELDS = {
    title: z.string().optional().describe('Card name; AI prompt fallback if body is empty.'),
    type: TYPE.optional(),
    tags: TAGS.optional(),
    note: NOTE.optional(),
    value: VALUE.optional(),
    valueType: VALUE_TYPE.optional(),
    roleId: ROLE_ID.optional(),
    roleKind: z.enum(['human', 'agent']).optional(),
    people: PEOPLE.optional(),
    description: z
        .string()
        .optional()
        .describe('Short plain-text description of a Role card. An empty string clears it.'),
    outputType: OUTPUT_TYPE.optional(),
    body: BODY.optional(),
    assignee: z.string().optional().describe('Human task only. Name or role displayed on the card. Empty clears.'),
    multiPartTemplate: z
        .boolean()
        .optional()
        .describe('Treat the task body as a multi-part TemplateLang template when copied for instantiation.'),
    criteria: CRITERIA.optional(),
    complexity: COMPLEXITY.optional(),
    settings: SETTINGS.optional(),
    at: AT.optional(),
    duration: DURATION.optional(),
    harnessUsage: HARNESS_USAGE.optional(),
    pullRequestId: PULL_REQUEST_ID.optional(),
    pullRequestStatus: PULL_REQUEST_STATUS.optional(),
    commitId: COMMIT_ID.optional(),
    commitStatus: COMMIT_STATUS.optional(),
    scriptType: z.enum(['system', 'python', 'nodejs']).optional()
        .describe('Interpreter for a system-script card. Defaults to system (/bin/sh). Python uses python3 and Node.js uses node.'),
    script: z.string().optional().describe('Script source. Empty clears.'),
    workingFolder: z.string().optional().describe('Script working directory as a DCMS link or context reference. Empty uses the DCMS root.'),
    containerProfile: z.string().optional().describe('Worker execution profile ID. For Python this selects the interpreter environment and packages. Empty uses the worker host.'),
    environment: z.record(z.string(), z.string()).optional().describe('Script environment variable names and value templates. Replaces the whole map. Use {} to clear.'),
    timeoutSeconds: z
        .number()
        .int()
        .positive()
        .max(2_147_483_647)
        .optional()
        .describe('Script timeout in seconds. Defaults to 300 on creation.'),
    maxPasses: MAX_PASSES.optional(),
    spot: SPOT.optional(),
    size: SIZE.optional(),
    status: STATUS.optional(),
    archived: z.boolean().optional().describe('Hide or restore the card.'),
    onSuccess: ON_SUCCESS.optional(),
    routes: ROUTES.optional(),
    workflow: z
        .string()
        .optional()
        .describe('Workflow group id on this board. Members share workflow values. Empty ungroups.'),
};
