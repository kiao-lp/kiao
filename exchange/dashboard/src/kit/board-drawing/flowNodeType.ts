/** Persisted and API type value for a parallel gateway. */
export const PARALLEL_GATEWAY = 'gateway';

export const TASK_TYPES = ['ai', 'human', 'hybrid', 'call'] as const;
export type TaskType = typeof TASK_TYPES[number];

export type FlowNodeType =
    TaskType | 'system-script' | 'start' | 'kiao-ready' | 'end' | 'shutdown' | 'scheduler' | 'harness-usage'
    | typeof PARALLEL_GATEWAY | 'exclusive-gateway' | 'limiter' | 'note' | 'value' | 'role';

export const FLOW_NODE_TYPE_LABELS: Record<FlowNodeType, string> = {
    ai: 'AI',
    human: 'Human',
    hybrid: 'Hybrid',
    call: 'Call',
    'system-script': 'Script',
    start: 'Start',
    'kiao-ready': 'Kiao Ready',
    end: 'End',
    shutdown: 'Shutdown',
    scheduler: 'Scheduler',
    'harness-usage': 'Harness usage',
    [PARALLEL_GATEWAY]: 'Parallel gateway',
    'exclusive-gateway': 'Exclusive gateway',
    limiter: 'Limiter',
    note: 'Note',
    value: 'Value',
    role: 'Role',
};

/** Omitted in files. Without a type or agent/model, legacy documents remain Human. */
export const FLOW_NODE_TYPE_DEFAULT: FlowNodeType = 'human';

export const isForAgent = (type: FlowNodeType): boolean => type === 'ai';

export const isManualTask = (type: string): boolean => type === 'human' || type === 'hybrid';

export const joins = (type: FlowNodeType): boolean => type === PARALLEL_GATEWAY || type === 'exclusive-gateway';

export const splits = (type: FlowNodeType): boolean => joins(type) || type === 'limiter';

export const usesSuccessorList = (type: FlowNodeType): boolean => splits(type) || type === 'system-script';

export const isWaitingEvent = (type: FlowNodeType): boolean => type === 'scheduler' || type === 'harness-usage';

export const isStartEvent = (type: FlowNodeType): boolean => type === 'start' || type === 'kiao-ready';

export const isTerminalEvent = (type: FlowNodeType): boolean => type === 'end' || type === 'shutdown';

export const isDisplay = (type: FlowNodeType): boolean => type === 'note' || type === 'value' || type === 'role';

/** Tasks own descriptions, stored in a separate task row keyed by flow node. */
export const isTask = (type: FlowNodeType): boolean => isForAgent(type) || isManualTask(type) || type === 'call';

export const acceptsPredecessor = (type: FlowNodeType): boolean => !isStartEvent(type) && !isDisplay(type);

export const passesInput = (type: FlowNodeType): boolean => type === 'call' || isWaitingEvent(type) || splits(type);

export const chains = (type: FlowNodeType): boolean => !isTerminalEvent(type) && !isDisplay(type);

export interface FlowNodeDataTypes {
    inputType?: string;
    outputType?: string;
}

export function readDataTypes(type: FlowNodeType, source: { inputType?: unknown; outputType?: unknown }): FlowNodeDataTypes {
    const input = acceptsPredecessor(type) && typeof source.inputType === 'string' ? source.inputType.trim() : '';
    const output = chains(type) && typeof source.outputType === 'string' ? source.outputType.trim() : '';
    if (passesInput(type)) {
        if (input && output && input !== output) return {};
        const shared = input || output;
        return shared ? { inputType: shared, outputType: shared } : {};
    }
    return { ...(input && { inputType: input }), ...(output && { outputType: output }) };
}
