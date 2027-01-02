import { getUiOptions, orderProperties, type UiSchema } from '@rjsf/utils';

export function itemPresentation(ui: UiSchema | undefined, index: number): UiSchema | undefined {
    const item = Array.isArray(ui?.items) ? ui.items[index] ?? ui.additionalItems : ui?.items;
    return item && typeof item === 'object' ? item : undefined;
}

// A saved answer can have fewer or more fields than the current schema.
export function orderedValueKeys(value: object, ui?: UiSchema): string[] {
    const keys = Object.keys(value);
    const { order } = getUiOptions(ui);
    if (!Array.isArray(order)) return keys;
    const fields = [...new Set(order.filter(key => key === '*' || keys.includes(key)))];
    if (!fields.includes('*')) fields.push('*');
    return orderProperties(keys, fields);
}
