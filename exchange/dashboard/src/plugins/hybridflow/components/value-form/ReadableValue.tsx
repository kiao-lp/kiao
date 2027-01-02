import React from 'react';
import { deepEquals, getUiOptions, optionsList, resolveUiSchema, type Registry, type RJSFSchema, type UiSchema } from '@rjsf/utils';
import { fieldLabel, type FormContract } from './validation';
import { itemPresentation, orderedValueKeys } from './presentation';
import styles from './ValueForm.module.css';

interface Props {
    value: unknown;
    schema?: RJSFSchema | boolean;
    uiSchema?: UiSchema;
    contract?: FormContract | null;
    registry?: Registry;
}

function fieldPresentation(schema: Props['schema'], ui: UiSchema | undefined, registry?: Registry) {
    return registry && schema && typeof schema === 'object' ? resolveUiSchema(schema, ui, registry) : ui;
}

export function ReadableValue({ value, schema, uiSchema, contract, registry }: Props): React.ReactNode {
    const declared = schema && typeof schema === 'object' ? schema : {};
    const resolved = contract?.utils.retrieveSchema(declared, value) ?? declared;
    const ui = fieldPresentation(declared, uiSchema, registry);
    const options = getUiOptions(ui, registry?.globalUiOptions);
    if (options.widget === 'hidden') return null;
    const alternatives = resolved.oneOf ? 'oneOf' : 'anyOf';
    const choices = resolved[alternatives] ?? [];
    if (resolved.enum && options.enumNames) {
        const selected = optionsList(resolved, ui)?.find(option => deepEquals(option.value, value));
        if (selected) return selected.label;
    }
    for (const [index, choice] of choices.entries()) {
        if (typeof choice !== 'object') continue;
        const option = contract?.utils.retrieveSchema(choice, value) ?? choice;
        const title = getUiOptions(fieldPresentation(choice, ui?.[alternatives]?.[index], registry)).title ?? option.title;
        if (title && (Object.hasOwn(option, 'const') && deepEquals(option.const, value) ||
            option.enum?.length === 1 && deepEquals(option.enum[0], value))) return title;
    }
    if (Array.isArray(value)) {
        const positions = resolved.prefixItems ?? (Array.isArray(resolved.items) ? resolved.items : []);
        const tail = Array.isArray(resolved.items) ? resolved.additionalItems : resolved.items;
        return value.length ? <ol className={styles.readList}>{value.map((entry, i) => {
            const item = positions[i] ?? tail;
            const itemUi = fieldPresentation(item, itemPresentation(ui, i), registry);
            const itemOptions = getUiOptions(itemUi, registry?.globalUiOptions);
            if (itemOptions.widget === 'hidden') return null;
            const title = itemOptions.title ?? (typeof item === 'object' ? (contract?.utils.retrieveSchema(item, entry) ?? item).title : undefined);
            return <li key={i}>{title && itemOptions.label !== false && <strong>{title} </strong>}
                <ReadableValue value={entry} schema={item} uiSchema={itemUi} contract={contract} registry={registry} /></li>;
        })}</ol> : 'Empty list';
    }
    if (value && typeof value === 'object') {
        const branches = choices.filter((option): option is RJSFSchema => typeof option === 'object');
        const choice = branches.length && contract ? branches[contract.utils.getClosestMatchingOption(value, branches)] : undefined;
        const branch = choice && contract?.utils.retrieveSchema(choice, value);
        const fieldsUi = choice ? { ...ui, ...fieldPresentation(choice, ui?.[alternatives]?.[choices.indexOf(choice)], registry) } : ui;
        const keys = orderedValueKeys(value, fieldsUi);
        return keys.length ? <dl className={styles.readFields}>{keys.map(key => {
            const entry = (value as Record<string, unknown>)[key];
            const property = branch?.properties?.[key] ?? resolved.properties?.[key] ?? resolved.additionalProperties;
            const propertyUi = fieldPresentation(property, fieldsUi?.[key] ?? fieldsUi?.additionalProperties, registry);
            const propertyOptions = getUiOptions(propertyUi, registry?.globalUiOptions);
            if (propertyOptions.widget === 'hidden') return null;
            const detail = property && typeof property === 'object' ? contract?.utils.retrieveSchema(property, entry) ?? property : {};
            return <div key={key}>{propertyOptions.label !== false && <dt>{propertyOptions.title ?? detail.title ?? fieldLabel(key)}</dt>}
                <dd><ReadableValue value={entry} schema={property} uiSchema={propertyUi} contract={contract} registry={registry} /></dd></div>;
        })}</dl> : 'No fields';
    }
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (value === undefined) return 'Not answered';
    if (value === null) return 'No value';
    return value === '' ? 'Empty text' : String(value);
}
