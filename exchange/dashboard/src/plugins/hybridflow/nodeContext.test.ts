import { expect, it } from 'vitest';
import { renderNodeContext, resolveWorkflowFolder } from './nodeContext';

it('resolves group definitions in their own scope and shadows complete values', () => {
    const board = { id: 'b', name: 'Board', boardFolder: '/{{context.name}}', values: {
        owner: '{{context.name}}', enabled: true, issue: 42, record: { x: 1 }, data: ['{{context.issue}}', '{{input}}'],
    } };
    const workflow = { id: 'w', name: 'Workflow', workflowFolder: '{{boardFolder}}/{{context.name}}', values: {
        issue: null, enabled: false, record: {}, parent: '{{board.data}}', loop: '{{context.loop}}',
    } };
    const values = { board, workflow, input: 99 };
    expect(renderNodeContext('{{context.owner}} {{context.issue}} {{context.enabled}}', values)).toBe('Board null false');
    expect(renderNodeContext('{{workflow.parent}}', values)).toBe('[42,"{{input}}"]');
    expect(renderNodeContext('{{context.record.x}} {{context.loop}}', values)).toBe('{{context.record.x}} {{context.loop}}');
    expect(renderNodeContext('{{context.issue}}', { board })).toBe('42');
    expect(resolveWorkflowFolder(workflow, undefined, board)).toBe('/Board/Workflow');
});
