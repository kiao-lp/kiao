import type { ContextGroup, GroupPatchDto } from './service/types';

export type GroupValues = NonNullable<ContextGroup['values']>;
export type GroupValuesPatch = Pick<GroupPatchDto, 'valuesType' | 'setValues' | 'removeValues'>;

export function parseGroupValues(text: string): { values: GroupValues } | { error: string } {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { error: 'Invalid JSON' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { error: 'Values must be a JSON object.' };
    }
    if (Object.hasOwn(parsed, 'id') || Object.hasOwn(parsed, 'name')) {
        return { error: 'Group ID and name are read-only in JSON.' };
    }
    return { values: parsed as GroupValues };
}

// PostgreSQL can return JSON object keys in a different order.
const orderedJson = (value: unknown): string | undefined => JSON.stringify(value, (_key, entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const record = entry as GroupValues;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
});

export const equalGroupValues = (a: unknown, b: unknown): boolean => a === b || orderedJson(a) === orderedJson(b);

export function diffGroupValues(before: GroupValues, after: GroupValues): GroupValuesPatch | null {
    const changed = Object.entries(after).filter(([field, value]) =>
        !Object.hasOwn(before, field) || !equalGroupValues(value, before[field]));
    const removed = Object.keys(before).filter(field => !Object.hasOwn(after, field));
    if (changed.length === 0 && removed.length === 0) return null;
    return {
        ...(changed.length > 0 && { setValues: Object.fromEntries(changed) }),
        ...(removed.length > 0 && { removeValues: removed }),
    };
}
