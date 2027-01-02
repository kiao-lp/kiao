import { isDisplay, isManualTask, type FlowNodeType } from './flowNodeType';
import {
    DRAFT, READY, TODO, BLOCKED, RUNNING, WAITING_REFRESH, INTERRUPTED, DONE, ERROR, readStatus, type FlowNodeStatus,
} from '@kiao-dashboard-kit/board-drawing';

export {
    DRAFT, READY, TODO, BLOCKED, RUNNING, WAITING_REFRESH, INTERRUPTED, DONE, ERROR,
    STATUS_LABELS, readStatus, type FlowNodeStatus,
} from '@kiao-dashboard-kit/board-drawing';

const AUTOMATIC_STATUSES = [READY, RUNNING, ERROR];
const AI_STATUSES = [DRAFT, READY, RUNNING, BLOCKED, WAITING_REFRESH, INTERRUPTED, DONE, ERROR];
const MANUAL_STATUSES = [DRAFT, READY, TODO, BLOCKED, RUNNING, DONE, ERROR];
const SCRIPT_STATUSES = [DRAFT, READY, RUNNING, INTERRUPTED, DONE, ERROR];

export const statusesFor = (type: FlowNodeType): readonly FlowNodeStatus[] => {
    if (type === 'ai') return AI_STATUSES;
    if (isManualTask(type)) return MANUAL_STATUSES;
    if (type === 'system-script') return SCRIPT_STATUSES;
    return isDisplay(type) ? [READY] : AUTOMATIC_STATUSES;
};

export const canEditRepeatability = (type: FlowNodeType): boolean =>
    type === 'ai' || isManualTask(type) || type === 'system-script';

export const readRepeatable = (type: FlowNodeType, raw?: unknown): boolean =>
    canEditRepeatability(type) ? raw === true : !isDisplay(type);

export const readNodeStatus = (type: FlowNodeType, raw: unknown): FlowNodeStatus => {
    const status = readStatus(raw);
    return statusesFor(type).includes(status) ? status : READY;
};

export const hasCompleted = (node: { status: FlowNodeStatus; repeatable: boolean; completion?: number }): boolean =>
    node.status === DONE || (node.repeatable && node.status === READY && (node.completion ?? 0) > 0);

export const canPlay = (status: FlowNodeStatus, type?: FlowNodeType): boolean =>
    status === READY || status === DONE || (status === INTERRUPTED && (type === 'ai' || type === 'scheduler'))
        || ((type === 'system-script' || type === 'kiao-ready' || type === 'call') && (status === ERROR || status === INTERRUPTED));

export const canWorkOn = (status: FlowNodeStatus): boolean => status === TODO || status === RUNNING || status === DONE;

export const taskInputsReadOnly = (type: FlowNodeType, status: FlowNodeStatus): boolean =>
    type === 'ai' && status !== DRAFT && status !== READY;
