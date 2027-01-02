import React from 'react';
import { Button, Select } from 'antd';
import { getDefaultRegistry } from '@rjsf/core';
import {
    ADDITIONAL_PROPERTY_FLAG, getSchemaType, getUiOptions, resolveUiSchema, toFieldPathId, type ArrayFieldTemplateProps, type ArrayFieldItemTemplateProps,
    type FieldProps, type RJSFSchema,
} from '@rjsf/utils';
import { AnswerTypeSelect, answerType, emptyAnswer, OpenValue, type AnswerType } from './OpenValue';
import { ReadableValue } from './ReadableValue';
import { itemPresentation } from './presentation';
import { fieldLabel } from './validation';
import styles from './ValueForm.module.css';

const DefaultField = getDefaultRegistry().fields.SchemaField;
const allowsAnyValue = (schema: unknown) => schema === undefined || schema === true ||
    (schema !== null && typeof schema === 'object' && Object.keys(schema).length === 0);

function TupleField(props: FieldProps) {
    const { schema, formData, fieldPathId, registry, onChange } = props;
    const values: unknown[] = Array.isArray(formData) ? formData : [];
    const positions: (RJSFSchema | boolean)[] = schema.prefixItems;
    const count = Math.max(values.length, Math.min(positions.length, schema.minItems ?? 0));
    const at = (i: number): RJSFSchema | boolean => positions[i] ?? (schema.items as RJSFSchema | boolean | undefined) ?? {};
    const Field = registry.fields.SchemaField;
    const next = at(count);
    const options = getUiOptions(props.uiSchema, registry.globalUiOptions);
    const description = options.description ?? schema.description;
    return <fieldset className={styles.collection}>{options.label !== false && <legend>{props.title}</legend>}
        {description && <small>{description}</small>}
        {Array.from({ length: count }, (_, index) => {
            const position = at(index);
            return <Field key={index} {...props} name={'Item ' + (index + 1)}
                uiSchema={itemPresentation(props.uiSchema, index)}
                schema={typeof position === 'boolean' ? (position ? {} : { not: {} }) : position}
                title={(typeof position === 'object' && position.title) || 'Item ' + (index + 1)}
                fieldPathId={toFieldPathId(index, registry.globalFormOptions, fieldPathId)}
                errorSchema={props.errorSchema?.[index]} formData={values[index]} required={index < (schema.minItems ?? 0)} />;
        })}
        <div className={styles.actions}>
            {options.addable !== false && next !== false && count < (schema.maxItems ?? Infinity) &&
                <Button size="small" onClick={() => {
                    const nextType = typeof next === 'object' ? getSchemaType(registry.schemaUtils.retrieveSchema(next)) : undefined;
                    const added = Array.from({ length: count }, (_, i) => values[i] ?? null);
                    const initial = nextType && nextType !== 'boolean' ? emptyAnswer(nextType as AnswerType) : null;
                    onChange([...added, initial], fieldPathId.path, undefined, fieldPathId.$id);
                }}>Add {(typeof next === 'object' && next.title) || 'item'}</Button>}
            {options.removable !== false && values.length > (schema.minItems ?? 0) && <Button size="small"
                onClick={() => onChange(values.slice(0, -1), fieldPathId.path, undefined, fieldPathId.$id)}>Remove last item</Button>}
        </div>
    </fieldset>;
}

export function ValueSchemaField(props: FieldProps) {
    const { fieldPathId, formData, registry, errorSchema, onChange } = props;
    const uiSchema = resolveUiSchema(props.schema, props.uiSchema, registry);
    const options = getUiOptions(uiSchema, registry.globalUiOptions);
    const retrieved = registry.schemaUtils.retrieveSchema(props.schema, formData);
    let resolved = retrieved;
    const root = fieldPathId.path.length === 0;
    const label = options.title ?? (resolved.title || (root ? registry.formContext.label : fieldLabel(props.name)) || props.title || 'Value');
    const write = (next: unknown) => onChange(next, fieldPathId.path, undefined, fieldPathId.$id);
    const objectOnly = root && registry.formContext.objectOnly;
    const title = objectOnly && !resolved.title && !options.title ? '' : label;
    // These legal schemas omit type. Give RJSF a widget type while validating the original.
    if (objectOnly && Array.isArray(resolved.type) && resolved.type.includes('object')) {
        resolved = { ...resolved, type: 'object' };
    } else if (!getSchemaType(resolved)) {
        if (resolved.items !== undefined || resolved.prefixItems) resolved = { ...resolved, type: 'array' };
        else if (registry.schemaUtils.isSelect(resolved)) resolved = { ...resolved, type: 'string' };
    }
    const type = getSchemaType(resolved);
    const open = !type && !resolved.oneOf && !resolved.anyOf && !resolved.items && !resolved.prefixItems;
    const declaredFields = Object.values(resolved.properties ?? {}).some(property =>
        typeof property !== 'object' || !(ADDITIONAL_PROPERTY_FLAG in property));
    const openObject = type === 'object' && !declaredFields && !resolved.patternProperties &&
        !resolved.oneOf && !resolved.anyOf && allowsAnyValue(resolved.additionalProperties);
    const openList = type === 'array' && !resolved.prefixItems && !resolved.oneOf && !resolved.anyOf && allowsAnyValue(resolved.items);
    const union = Array.isArray(resolved.type) ? resolved.type : undefined;
    const actualType = answerType(formData);
    const selected = actualType === 'number' && union?.includes('integer') && !union.includes('number') ? 'integer' : actualType;
    const reserved = registry.formContext.objectOnly && fieldPathId.path.length === 1 &&
        (props.name === 'id' || props.name === 'name');
    const errors = errorSchema?.__errors?.map(message => <div key={message} className={styles.issue}>{message}</div>);
    if (options.widget === 'hidden') return null;
    if (props.readonly || props.disabled || resolved.readOnly || options.readonly || options.disabled || reserved) {
        return <div className={styles.openField}>{title && options.label !== false && <strong>{title}</strong>}
            <ReadableValue value={formData} schema={resolved} uiSchema={uiSchema} registry={registry} contract={registry.formContext.contract} /></div>;
    }
    if (!options.field && (open || openObject || openList)) {
        const description = options.description ?? resolved.description;
        return <>{description && <small>{description}</small>}
            <OpenValue label={label} uiSchema={uiSchema} showLabel={!!title} value={formData} id={fieldPathId.$id} groupRoot={objectOnly}
                fixedType={objectOnly || openObject ? 'object' : openList ? 'array' : undefined}
                onChange={write} />{options.help && <small>{options.help}</small>}{errors}</>;
    }
    if (Array.isArray(resolved.prefixItems) && !options.field) return <><TupleField {...props} schema={resolved} uiSchema={uiSchema} title={label} />{errors}</>;

    const fieldType = union ? selected : type;
    const presentation = { ...uiSchema, 'ui:title': title };
    if (fieldType === 'boolean' && !options.widget) presentation['ui:widget'] = 'select';
    const showType = union && !resolved.enum && !resolved.oneOf && !resolved.anyOf;
    const fieldSchema = showType && selected ? { ...resolved, type: selected } : resolved === retrieved ? props.schema : resolved;
    // RJSF only renders schema properties. Older saved values can have additional fields.
    const stored = fieldType === 'object' && answerType(formData) === 'object' && !resolved.oneOf && !resolved.anyOf
        ? Object.entries(formData) : [];
    const additional = stored.filter(([name]) => !Object.hasOwn(resolved.properties ?? {}, name));
    return <>
        {showType && <AnswerTypeSelect label={label} types={union} type={selected}
            onChange={next => write(emptyAnswer(next))} />}
        {showType && (!selected || !union.includes(selected)) ? errors
            : fieldType === 'null' ? <div className={styles.openField}>
                <label htmlFor={fieldPathId.$id}>{label}</label>
                <Select id={fieldPathId.$id} aria-label={label} size="small" value={formData === null ? 'null' : ''}
                    options={[{ value: '', label: 'Not answered' }, { value: 'null', label: 'No value' }]}
                    onChange={next => write(next === 'null' ? null : undefined)} />{errors}</div>
            : <DefaultField {...props} title={label} uiSchema={presentation} schema={fieldSchema} />}
        {additional.map(([key, entry]) => <div className={styles.item} key={key}>
            <strong>{fieldLabel(key)}</strong>
            <div><ReadableValue value={entry} /></div>
            <Button size="small" aria-label={'Remove ' + fieldLabel(key)}
                onClick={() => write(Object.fromEntries(stored.filter(([name]) => name !== key)))}>Remove</Button>
        </div>)}
    </>;
}

export function ArrayTemplate({ title, schema, uiSchema, registry, items, canAdd, onAddClick, optionalDataControl }: ArrayFieldTemplateProps) {
    const options = getUiOptions(uiSchema, registry.globalUiOptions);
    const item = schema.items;
    const label = item && typeof item === 'object' && !Array.isArray(item)
        ? getUiOptions(resolveUiSchema(item, itemPresentation(uiSchema, items.length), registry)).title ?? registry.schemaUtils.retrieveSchema(item).title : '';
    const description = options.description ?? schema.description;
    return <fieldset className={styles.collection}>{options.label !== false && <legend>{options.title ?? title}</legend>}{optionalDataControl}
        {description && <small>{description}</small>}{items}
        {canAdd && <Button size="small" onClick={onAddClick}>Add {label || 'item'}</Button>}
    </fieldset>;
}

export function ArrayItemTemplate({ children, buttonsProps, index }: ArrayFieldItemTemplateProps) {
    const { hasRemove, onRemoveItem, hasMoveUp, onMoveUpItem, hasMoveDown, onMoveDownItem } = buttonsProps;
    return <div className={styles.item}>{children}<div className={styles.actions}>
        {hasMoveUp && <Button size="small" aria-label={'Move item ' + (index + 1) + ' up'} onClick={onMoveUpItem}>↑</Button>}
        {hasMoveDown && <Button size="small" aria-label={'Move item ' + (index + 1) + ' down'} onClick={onMoveDownItem}>↓</Button>}
        {hasRemove && <Button size="small" aria-label={'Remove item ' + (index + 1)} onClick={onRemoveItem}>Remove</Button>}
    </div></div>;
}
