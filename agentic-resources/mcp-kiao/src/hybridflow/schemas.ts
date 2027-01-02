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
        'hybrid',
        'call',
        'ai',
        'system-script',
        'start',
        'kiao-ready',
        'end',
        'shutdown',
        'scheduler',
        'harness-usage',
        'gateway',
        'exclusive-gateway',
        'limiter',
        'note',
        'value',
        'role',
    ])
    .describe('Card type. See hybridflow references/cards.md.');
const NOTE = z.string().describe('Note card Markdown. Use {{context.field}} or {{role.ID}}.');
const VALUE = z.unknown().describe('Value card JSON payload.');
const VALUE_TYPE = z.string().describe('Value type: empty, "json-schema", or a same-board schema value id.');
const ROLE_ID = z
    .string()
    .describe('Board-local Role ID for {{role.ID}}. Letters A–Z, digits, underscores and hyphens. Empty clears.');
const PEOPLE = z
    .array(z.string())
    .describe('People on a Role card, one plain-text line per entry. Whole replacement.');
const DATA_TYPE = z
    .string()
    .describe(
        'Schema ID from board_schema_values. Empty clears it. Calls, waits, gateways and limiters share one type. See hybridflow references/structured-data.md.',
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
        runner: z.string().optional().describe('Runner id from runner_list for AI, Start, Kiao Ready, Scheduler or Script. Omit to keep the current worker. Unassigned Kiao Ready starts on every worker.'),
        extra: z.record(z.string(), z.string()).optional().describe('Preserved extension settings.'),
    })
    .strict()
    .describe('Execution settings; whole replacement, including runner and extra.');
const AT = z
    .string()
    .describe('Scheduler in runner local time. Once with YYYY-MM-DDTHH:mm or a value reference. '
        + 'Repeat with daily 09:00, weekly Mon 09:00 or monthly 1 09:00. Alternative to duration. Empty clears.');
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
export const CARD_TEST_FIELDS = {
    name: z.string().trim().min(1),
    description: z.string().optional(),
    input: z.json().optional().describe('Sample input available through {{input}} references.'),
    variables: z.record(z.string(), z.json()).optional().describe('Context overrides for this example.'),
    containerProfile: z.string().optional().describe('Execution profile ID. Omit to inherit the card, or use an empty string for the worker host.'),
    expect: z.object({
        schema: z.union([z.record(z.string(), z.json()), z.boolean()]).optional(),
        output: z.json().optional(),
        cel: z.array(z.string().trim().min(1)).optional(),
        exitCode: z.number().int().min(0).max(255).optional(),
        status: z.enum(['done', 'blocked', 'error']).optional(),
        criteria: z.string().trim().max(4096).optional().describe('Author criteria for an optional separate AI evaluator.'),
    }).strict().optional(),
};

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
    inputType: DATA_TYPE.optional(),
    outputType: DATA_TYPE.optional(),
    body: BODY.optional(),
    assignee: z.string().optional().describe('Human and Hybrid tasks. Name or role displayed on the card. Empty clears.'),
    multiPartTemplate: z
        .boolean()
        .optional()
        .describe('Treat the task body as a multi-part TemplateLang template when copied for instantiation.'),
    repeatable: z.boolean().optional()
        .describe('AI, Human, Hybrid or Script only. Return to Ready on success. Defaults to false.'),
    criteria: CRITERIA.optional(),
    complexity: COMPLEXITY.optional(),
    settings: SETTINGS.optional(),
    at: AT.optional(),
    duration: DURATION.optional(),
    enabled: z.boolean().optional().describe('Kiao Ready only. Start the chain once each time the worker becomes ready. Defaults to false.'),
    deleteWorkflowFolder: z.boolean().optional().describe('End event only. Delete the workflow folder created by Start, including its contents. Defaults to false.'),
    call: z.object({
        startId: z.string().trim().optional().describe('Start event ID on any board, or @key in this batch. Required to play.'),
        value: z.enum(['none', 'description', 'input']).optional().describe('Send nothing (default), the literal body or the predecessor output.'),
        wait: z.boolean().optional().describe('Wait for the called chain to succeed before advancing. Default false.'),
    }).strict().optional().describe('Call task options. Replace the whole object.'),
    harnessUsage: HARNESS_USAGE.optional(),
    scriptType: z.enum(['system', 'python', 'nodejs']).optional()
        .describe('Interpreter for a system-script card. Defaults to system (/bin/sh). Python uses python3 and Node.js uses node.'),
    script: z.string().optional().describe('Script source. Empty clears.'),
    workingFolder: z.string().optional().describe('Script working directory as a DCMS link or context reference. Empty uses the DCMS root.'),
    containerProfile: z.string().optional().describe('Worker execution profile ID. For Python this selects the interpreter environment and packages. Empty uses the worker host.'),
    tests: z.array(z.object({ id: z.string().min(1), ...CARD_TEST_FIELDS }).strict()).optional()
        .describe('Named Script or AI tests. Replaces definitions. Use board_put_test to update one test.'),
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
    archived: z.boolean().optional().describe('Archive the card and release its links, or restore it after checking the links.'),
    onSuccess: ON_SUCCESS.optional(),
    routes: ROUTES.optional(),
    workflow: z
        .string()
        .optional()
        .describe('Workflow group id on this board. Members share workflow values. Empty ungroups.'),
};
