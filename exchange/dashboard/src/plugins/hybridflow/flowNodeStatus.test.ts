import { describe, it, expect } from 'vitest';
import lifecycle from '../../../../../testdata/hybridflow/node-lifecycle.json';
import { FLOW_NODE_TYPE_ORDER, type FlowNodeType } from './flowNodeType';
import { canEditRepeatability, canPlay, canWorkOn, readNodeStatus, readRepeatable, readStatus, STATUS_LABELS, statusesFor } from './flowNodeStatus';

describe('reading where a flow node stands', () => {
    it('reads the nine words it knows', () => {
        expect(readStatus('draft')).toBe('draft');
        expect(readStatus('ready')).toBe('ready');
        expect(readStatus('todo')).toBe('todo');
        expect(readStatus(' blocked ')).toBe('blocked');
        expect(readStatus('running')).toBe('running');
        expect(readStatus('waiting-refresh')).toBe('waiting-refresh');
        expect(readStatus(' interrupted ')).toBe('interrupted');
        expect(readStatus('done')).toBe('done');
        expect(readStatus(' error ')).toBe('error');
    });

    it('reads anything else as ready', () => {
        expect(readStatus(undefined)).toBe('ready');
        expect(readStatus('')).toBe('ready');
        expect(readStatus('on-hold')).toBe('ready');
        expect(readStatus(2)).toBe('ready');
        expect(readStatus({ status: 'done' })).toBe('ready');
    });

    it('names them in the order a flow node lives them', () => {
        expect(Object.entries(STATUS_LABELS)).toEqual([
            ['draft', 'Draft'], ['ready', 'Ready'], ['todo', 'To do'], ['blocked', 'Blocked'],
            ['running', 'In progress'], ['waiting-refresh', 'Waiting refresh'],
            ['interrupted', 'Interrupted'], ['done', 'Done'], ['error', 'Error'],
        ]);
    });
});

describe('what may be played', () => {
    it('plays ready and done flow nodes', () => {
        expect(canPlay('ready')).toBe(true);
        expect(canPlay('done')).toBe(true);
    });

    it('allows a fresh Kiao Ready start after a failed or interrupted attempt', () => {
        expect(canPlay('interrupted', 'kiao-ready')).toBe(true);
        expect(canPlay('error', 'kiao-ready')).toBe(true);
        expect(canPlay('blocked', 'kiao-ready')).toBe(false);
        expect(canPlay('draft', 'kiao-ready')).toBe(false);
    });

    it('leaves every other flow node alone', () => {
        expect(canPlay('draft')).toBe(false);
        expect(canPlay('todo')).toBe(false);
        expect(canPlay('blocked')).toBe(false);
        expect(canPlay('running')).toBe(false);
        expect(canPlay('waiting-refresh')).toBe(false);
        expect(canPlay('interrupted')).toBe(false);
        expect(canPlay('error')).toBe(false);
    });

    it('offers work on a human task that is to do, in progress or done', () => {
        expect(canWorkOn('todo')).toBe(true);
        expect(canWorkOn('running')).toBe(true);
        expect(canWorkOn('ready')).toBe(false);
        expect(canWorkOn('done')).toBe(true);
    });
});

it('shares the store rules for node statuses and repeatability', () => {
    expect(lifecycle.flatMap(rule => rule.types).sort()).toEqual([...FLOW_NODE_TYPE_ORDER].sort());
    for (const rule of lifecycle) {
        for (const type of rule.types as FlowNodeType[]) {
            expect(statusesFor(type)).toEqual(rule.statuses);
            expect(canEditRepeatability(type)).toBe(rule.configurable);
            expect(readRepeatable(type)).toBe(rule.byDefault);
            expect(readRepeatable(type, true)).toBe(rule.configurable || rule.byDefault);
        }
    }
    expect(readNodeStatus('scheduler', 'done')).toBe('ready');
    expect(readNodeStatus('hybrid', 'waiting-refresh')).toBe('ready');
});
