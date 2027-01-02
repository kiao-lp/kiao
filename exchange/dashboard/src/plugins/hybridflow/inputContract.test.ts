import { expect, it } from 'vitest';
import { flowNodeInput, readBoardContent } from './boardContent';
import { pendingInputSchema, requiresInputPath } from './inputContract';

const schema = {
    type: 'object', required: ['reports', 'record'],
    properties: {
        reports: { type: 'array', minItems: 1, items: { $ref: '#/$defs/report' } },
        record: { $ref: '#/$defs/report' },
        optional: { $ref: '#/$defs/report' },
    },
    $defs: { report: { type: 'object', required: ['commit'] } },
};

it('reads the output of a completed repeatable predecessor as current input', () => {
    const schemaId = crypto.randomUUID();
    const { flowNodes } = readBoardContent({ flowNodes: [
        { id: 'task', type: 'ai', inputType: schemaId },
        {
            id: 'source', type: 'system-script', repeatable: true, completion: 9, status: 'ready',
            onSuccess: { flowNodes: ['task'] }, outputType: schemaId, output: { commit: 'saved' },
        },
        { id: schemaId, type: 'value', valueType: 'json-schema', value: schema },
    ] });
    const [task] = flowNodes;
    expect(flowNodeInput({ flowNodes }, task)).toEqual({ commit: 'saved' });
    expect(pendingInputSchema(task, flowNodes, [])).toBeUndefined();
});

it.each([
    ['record.commit', true],
    ['record.commit.sha', false],
    ['record.missing', false],
    ['optional.commit', false],
    ['reports.0.commit', true],
    ['reports.1.commit', false],
    ['reports.-1', false],
    ['reports.length', false],
    ['reports.0.missing', false],
])('checks every required segment of %s', (path, expected) => {
    expect(requiresInputPath(schema, path.split('.'))).toBe(expected);
});

it.each([
    undefined, null, false, true, {}, { type: 'object', required: 'commit' },
    { type: ['object', 'null'], required: ['commit'] }, { $ref: '#/$defs/missing' }, { $ref: '#' },
])('does not assume a named field for schema %j', value => {
    expect(requiresInputPath(value, ['commit'])).toBe(false);
});

it.each([
    { prefixItems: [schema] },
    { items: [schema] },
])('checks tuple positions against the minimum length for %j', tuple => {
    const array = { type: 'array', ...tuple };
    expect(requiresInputPath(array, ['0'])).toBe(false);
    expect(requiresInputPath({ ...array, minItems: 1 }, ['0', 'reports'])).toBe(true);
});

it('checks required fields beyond the fixed part of a tuple', () => {
    const tuple = { type: 'array', minItems: 2, items: [{ type: 'string' }], additionalItems: schema };
    expect(requiresInputPath(tuple, ['1', 'reports'])).toBe(true);
    expect(requiresInputPath(tuple, ['1', 'optional'])).toBe(false);
});
