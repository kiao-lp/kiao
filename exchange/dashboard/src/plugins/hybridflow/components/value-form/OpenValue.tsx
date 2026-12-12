import React, { useId, useState } from 'react';
import { Button, Input, InputNumber, Select } from 'antd';
import { getUiOptions, type UiSchema } from '@rjsf/utils';
import { fieldLabel } from './validation';
import { itemPresentation, orderedValueKeys } from './presentation';
import { ReadableValue } from './ReadableValue';
import styles from './ValueForm.module.css';

const typeLabels = { string: 'Text', number: 'Number', integer: 'Whole number', boolean: 'Yes or no', object: 'Named fields', array: 'List', null: 'No value' };
export type AnswerType = keyof typeof typeLabels;
const openTypes: AnswerType[] = ['string', 'number', 'boolean', 'object', 'array', 'null'];

export function answerType(value: unknown): AnswerType | undefined {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    const type = typeof value;
    if (type === 'object' || type === 'boolean' || type === 'number' || type === 'string') return type;
    return undefined;
}

export function emptyAnswer(type: AnswerType): unknown {
    switch (type) {
        case 'object': return {};
        case 'array': return [];
        case 'number': case 'integer': return 0;
        case 'boolean': return false;
        case 'null': return null;
        case 'string': return '';
    }
}

export function AnswerTypeSelect({ label, type, types = openTypes, onChange }: {
    label: string; type?: AnswerType; types?: AnswerType[]; onChange: (type: AnswerType) => void;
}) {
    return <Select<AnswerType> aria-label={label + ' answer type'} size="small" value={type && types.includes(type) ? type : null}
        placeholder="Choose an answer type" options={types.map(value => ({ value, label: typeLabels[value] }))} onChange={onChange} />;
}

interface OpenValueProps {
    value: unknown;
    label: string;
    id?: string;
    showLabel?: boolean;
    uiSchema?: UiSchema;
    fixedType?: AnswerType;
    groupRoot?: boolean;
    onChange: (value: unknown) => void;
}

function NamedFields({ value, onChange, groupRoot, uiSchema }: Pick<OpenValueProps, 'value' | 'onChange' | 'groupRoot' | 'uiSchema'>) {
    const [name, setName] = useState('');
    const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const fields = orderedValueKeys(record, uiSchema).map(key => [key, record[key]] as const);
    const duplicate = fields.some(([key]) => key === name.trim());
    const reserved = groupRoot && (name.trim() === 'id' || name.trim() === 'name');
    const add = () => {
        if (!name.trim() || duplicate || reserved) return;
        onChange(Object.fromEntries([...fields, [name.trim(), '']]));
        setName('');
    };
    return <>
        {fields.map(([key, entry]) => {
            const fieldUi = uiSchema?.[key] ?? uiSchema?.additionalProperties;
            const options = getUiOptions(fieldUi);
            if (options.widget === 'hidden') return null;
            return <div className={styles.item} key={key}>
                <OpenValue value={entry} label={fieldLabel(key)} uiSchema={fieldUi} onChange={next => onChange(Object.fromEntries(
                    fields.map(pair => pair[0] === key ? [key, next] : pair),
                ))} />
                <Button size="small" disabled={options.readonly || options.disabled} aria-label={'Remove ' + (options.title ?? key)}
                    onClick={() => onChange(Object.fromEntries(fields.filter(pair => pair[0] !== key)))}>Remove</Button>
            </div>;
        })}
        <div className={styles.actions}>
            <Input size="small" aria-label="New field name" placeholder="Field name" value={name}
                onChange={event => setName(event.target.value)} onPressEnter={event => { event.preventDefault(); add(); }} />
            <Button size="small" disabled={!name.trim() || duplicate || reserved} onClick={add}>Add field</Button>
        </div>
        {duplicate && <span role="alert">A field already has this name.</span>}
        {reserved && <span role="alert">The group already has a name and an ID. Choose another field name.</span>}
    </>;
}

// A completely open schema still has to be usable with an empty or deeply nested value.
export function OpenValue({ value, label: defaultLabel, showLabel = true, uiSchema, fixedType, onChange, id, groupRoot }: OpenValueProps) {
    const localId = useId();
    const options = getUiOptions(uiSchema);
    const label = options.title ?? defaultLabel;
    const inputId = id ?? localId;
    const type = fixedType ?? answerType(value);
    const items: unknown[] = Array.isArray(value) ? value : [];
    if (options.widget === 'hidden') return null;
    if (options.readonly || options.disabled) return <div className={styles.openField} role="group" aria-label={label}>
        {showLabel && options.label !== false && <strong>{label}</strong>}
        <ReadableValue value={value} uiSchema={uiSchema} />
    </div>;
    return <div className={styles.openField} role="group" aria-label={label}>
        {showLabel && options.label !== false && <label htmlFor={inputId}>{label}</label>}
        {!fixedType && <AnswerTypeSelect label={label} type={type} onChange={next => onChange(emptyAnswer(next))} />}
        {type === 'object' && <NamedFields value={value} onChange={onChange} groupRoot={groupRoot} uiSchema={uiSchema} />}
        {type === 'array' && <>
            {items.map((entry, index) => {
                const itemUi = itemPresentation(uiSchema, index);
                const itemOptions = getUiOptions(itemUi);
                if (itemOptions.widget === 'hidden') return null;
                return <div className={styles.item} key={index}>
                    <OpenValue value={entry} label={'Item ' + (index + 1)} uiSchema={itemUi}
                        onChange={next => onChange(items.map((old, i) => i === index ? next : old))} />
                    {options.removable !== false && <Button size="small" aria-label={'Remove item ' + (index + 1)}
                        disabled={itemOptions.readonly || itemOptions.disabled}
                        onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove</Button>}
                </div>;
            })}
            {options.addable !== false && <Button size="small" onClick={() => onChange([...items, ''])}>Add item</Button>}
        </>}
        {type === 'string' && (options.widget === 'textarea'
            ? <Input.TextArea id={inputId} aria-label={label} value={String(value ?? '')} placeholder={options.placeholder}
                onChange={event => onChange(event.target.value)} />
            : <Input size="small" id={inputId} aria-label={label} value={String(value ?? '')} placeholder={options.placeholder}
                onChange={event => onChange(event.target.value)} />)}
        {(type === 'integer' || type === 'number') && <InputNumber size="small" id={inputId} aria-label={label}
            value={typeof value === 'number' ? value : null} onChange={onChange} />}
        {type === 'boolean' && <Select id={inputId} aria-label={label} size="small" value={typeof value === 'boolean' ? String(value) : null}
            options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]}
            onChange={next => onChange(next === 'true')} />}
    </div>;
}
