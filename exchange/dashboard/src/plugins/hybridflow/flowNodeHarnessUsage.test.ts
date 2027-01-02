import { describe, expect, it } from 'vitest';
import { flowNodeConfigurationIssues, isRunnable, readFlowNode, writeFlowNode } from './boardContent';
import { editFlowNode } from './boardOps';
import { newFlowNodeDto, patchOf } from './boardWrites';
import { flowNodeClipText, preparePastedFlowNodes, readBoardClip } from './boardClip';
import { usageWindowLabel } from './flowNodeHarnessUsage';
import { symbolKindOf } from '@kiao-dashboard-kit/board-drawing';

const harnessUsage = { harness: 'codex', windowMinutes: 300, operator: '<=', percent: 0 } as const;
const fields = { type: 'harness-usage', harnessUsage };

describe('Harness usage', () => {
    it('preserves a zero threshold on the board, clipboard and wire', () => {
        const node = readFlowNode({ ...fields, onSuccess: { flowNode: 'next' } })!;
        expect(symbolKindOf(node.type)).toBe('event');
        expect(isRunnable(node)).toBe(true);
        expect(writeFlowNode(node)).toMatchObject(fields);
        expect(newFlowNodeDto(node)).toMatchObject({ ...fields, onSuccess: { flowNode: 'next' } });
        expect(patchOf({ harnessUsage })).toEqual({ harnessUsage });
        const clip = readBoardClip(flowNodeClipText(node));
        expect(clip?.kind === 'nodes' && preparePastedFlowNodes(clip.flowNodes)[0]).toMatchObject(fields);
        const edited = editFlowNode({ flowNodes: [node], workflows: [] }, node.id, { type: 'human' });
        expect(edited?.flowNodes[0].harnessUsage).toBeUndefined();
    });

    it.each([
        [{ harness: ' ' }, 'Harness'], [{ windowMinutes: 0 }, 'Limit'], [{ windowMinutes: 0.5 }, 'Limit'],
        [{ operator: '>' }, 'Comparison'], [{ percent: -1 }, 'Percentage'], [{ percent: 101 }, 'Percentage'],
        [{ percent: undefined }, 'Percentage'], [{ percent: 50.5 }, 'Percentage'],
    ] as const)('keeps incomplete settings unplayable (%j)', (invalid, label) => {
        const node = readFlowNode({ type: 'harness-usage', harnessUsage: { ...harnessUsage, ...invalid } })!;
        expect(isRunnable(node)).toBe(false);
        expect(flowNodeConfigurationIssues(node)).toContainEqual({ label, description: 'is required.' });
    });

    it('labels any duration supplied by the harness', () => {
        expect([60, 300, 10080, 90].map(minutes => usageWindowLabel(minutes)))
            .toEqual(['1 hour', '5 hours', '7 days', '90 minutes']);
    });
});
