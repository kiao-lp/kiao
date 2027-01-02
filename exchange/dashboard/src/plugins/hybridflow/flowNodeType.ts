import {
    AGENT_KEY, EFFORT_KEY, FOLDER_KEY, MODEL_KEY, PERMISSION_KEY, RUNNER_KEY,
    SettingsChanges, FlowNodeSettings, type AIDefaults, withSettings,
} from './flowNodeSettings';

import {
    TASK_TYPES, PARALLEL_GATEWAY, FLOW_NODE_TYPE_LABELS, FLOW_NODE_TYPE_DEFAULT, type FlowNodeType,
    isForAgent, isTask, isStartEvent, isTerminalEvent, isWaitingEvent, usesSuccessorList,
} from '@kiao-dashboard-kit/board-drawing';

export {
    TASK_TYPES, PARALLEL_GATEWAY, FLOW_NODE_TYPE_LABELS, FLOW_NODE_TYPE_DEFAULT, type FlowNodeType, type TaskType,
    isForAgent, isTask, isManualTask, isDisplay, joins, splits, acceptsPredecessor, chains, passesInput, isStartEvent, isTerminalEvent, isWaitingEvent, usesSuccessorList,
} from '@kiao-dashboard-kit/board-drawing';

export const FLOW_NODE_TYPE_ORDER: FlowNodeType[] = [
    ...TASK_TYPES, 'system-script', 'start', 'kiao-ready', 'end', 'shutdown', 'scheduler', 'harness-usage',
    PARALLEL_GATEWAY, 'exclusive-gateway', 'limiter', 'note', 'value', 'role',
];

/** Canvas creation defaults to AI, independently of the legacy file default. */
export const NEW_FLOW_NODE_TYPE: FlowNodeType = 'ai';

/** Automatic tool approval; request only if the agent's harness advertises this mode. */
export const BYPASS_PERMISSION = 'bypassPermissions';

/** New AI tasks require a selected agent before they can play. */
export const NO_AGENT = '';

const KNOWN = Object.keys(FLOW_NODE_TYPE_LABELS) as FlowNodeType[];

export const isRetiredFlowNodeType = (raw: unknown): boolean => {
    const type = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return type === 'bitbucket-pr-status' || type === 'bitbucket-commit-status';
};

/** Legacy boards infer AI from an agent or, before managed agents, a model. */
export const readType = (raw: unknown, settings: FlowNodeSettings): FlowNodeType => {
    const said = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if ((KNOWN as string[]).includes(said)) return said as FlowNodeType;
    return settings.agent || settings.model ? 'ai' : FLOW_NODE_TYPE_DEFAULT;
};

export const saysType = (type: FlowNodeType): boolean => type !== FLOW_NODE_TYPE_DEFAULT;

export const hasRoutes = (type: FlowNodeType): boolean => type === 'exclusive-gateway' || type === 'system-script';

/** The runner executes these nodes directly. */
export const runsItself = (type: FlowNodeType): boolean =>
    type === 'call' || isStartEvent(type) || isTerminalEvent(type) || isWaitingEvent(type) || usesSuccessorList(type);

export function readEventOptions(
    type: string | undefined, source: { enabled?: unknown; deleteWorkflowFolder?: unknown }, missingRunner = false,
) {
    if (type === 'kiao-ready' && source.enabled === true && !missingRunner) return { enabled: true };
    if (type === 'end' && source.deleteWorkflowFolder === true) return { deleteWorkflowFolder: true };
    return {};
}

/** Transition controls what happens to the AI conversation on completion. */
export const hasTransition = (type: FlowNodeType): boolean => isForAgent(type);

export const hasFolder = (type: FlowNodeType): boolean => isTask(type) && type !== 'call';

/**
 * AI preserves an explicit agent. Manual tasks retain their folder and clear turn settings.
 */
export const typeChanges = (
    settings: FlowNodeSettings, next: FlowNodeType,
): SettingsChanges => {
    if (next === 'ai') {
        return { [AGENT_KEY]: settings.agent || NO_AGENT };
    }
    const bare: SettingsChanges = {
        [AGENT_KEY]: undefined, [MODEL_KEY]: undefined,
        ...(settings.harness ? { harness: undefined } : {}),
        ...(settings.profileId ? { profileId: undefined } : {}),
        [EFFORT_KEY]: undefined, [PERMISSION_KEY]: undefined,
        ...(['start', 'kiao-ready', 'scheduler', 'system-script'].includes(next) ? {} : { [RUNNER_KEY]: undefined }),
    };
    return hasFolder(next) ? bare : { ...bare, [FOLDER_KEY]: undefined };
};

/** Mirror the store when drawing an optimistic new task. */
export const newFlowNodeSettings = (
    type: FlowNodeType = NEW_FLOW_NODE_TYPE, defaults?: AIDefaults, agent?: string,
): FlowNodeSettings => {
    if (!isForAgent(type)) return {};
    if (agent && agent !== defaults?.agent) return withSettings({ agent }, { permission: defaults?.permission });
    return { ...defaults };
};

/**
 * Legacy settings can name a harness in the agent field. Use it to look up editor options.
 * An empty result selects editor defaults only.
 */
export const settingsHarness = (
    settings: FlowNodeSettings, agents: { id: string; harnesses: string[]; published?: { harnesses: string[] } }[],
): string => {
    if (!settings.agent) return '';
    if (settings.harness) return settings.harness;
    const agent = agents.find(agent => agent.id === settings.agent);
    if (!agent) return settings.agent;
    const supported = agent.published?.harnesses ?? agent.harnesses;
    return supported.length === 1 ? supported[0] : '';
};
