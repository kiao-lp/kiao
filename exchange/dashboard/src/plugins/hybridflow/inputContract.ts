import { findSchemaDefinition, isObject } from '@rjsf/utils';
import type { FlowNode } from './boardContent';
import { predecessors } from './flowConnections';
import { hasCompleted } from './flowNodeStatus';
import type { SchemaValueDto } from './service/types';
import { schemaDefinition } from './valueType';

/** Only a connected producer can promise a future input. A completed result stands on its own. */
export function pendingInputSchema(task: FlowNode, nodes: FlowNode[], catalog: readonly SchemaValueDto[]) {
    const sources = predecessors(nodes, task.id);
    const [source] = sources;
    if (sources.length !== 1 || source.id === task.id || hasCompleted(source) || !source.outputType) return;
    if (task.inputType && task.inputType !== source.outputType) return;
    return schemaDefinition(source.outputType, nodes, catalog)?.value;
}

/** Every segment must be present, including the parent objects and the requested array position. */
export function requiresInputPath(root: unknown, path: readonly string[]): boolean {
    if (!isObject(root)) return root === true && path.length === 0;
    let schema: unknown = root;
    for (const key of path) {
        if (isObject(schema) && schema.$ref) {
            try {
                schema = findSchemaDefinition(schema.$ref, root);
            } catch {
                return false;
            }
        }
        if (!isObject(schema)) return false;
        if (schema.type === 'object') {
            if (!Array.isArray(schema.required) || !schema.required.includes(key)) return false;
            schema = schema.properties?.[key];
        } else if (schema.type === 'array') {
            const index = Number(key);
            if (!/^[+-]?\d+$/.test(key) || index < 0 || !Number.isInteger(schema.minItems) || index >= schema.minItems) return false;
            schema = Array.isArray(schema.items) ? schema.items[index] ?? schema.additionalItems
                : schema.prefixItems?.[index] ?? schema.items;
        } else return false;
    }
    return schema !== false;
}
