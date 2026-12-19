import React, { useId, useMemo } from 'react';
import { Button, ConfigProvider } from 'antd';
import Form from '@rjsf/antd';
import { getDefaultRegistry } from '@rjsf/core';
import { getSchemaType, type Experimental_DefaultFormStateBehavior, type UiSchema } from '@rjsf/utils';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { formContract, initialFormValue } from './validation';
import { ArrayItemTemplate, ArrayTemplate, ValueSchemaField } from './SchemaFields';
import { ReadableValue } from './ReadableValue';

const fields = { SchemaField: ValueSchemaField };
const templates = { ArrayFieldTemplate: ArrayTemplate, ArrayFieldItemTemplate: ArrayItemTemplate };
const defaults: Experimental_DefaultFormStateBehavior = {
    constAsDefaults: 'skipOneOf', emptyObjectFields: 'skipDefaults',
    arrayMinItems: { populate: 'never' }, allOf: 'skipDefaults',
};

interface Props {
    text: string;
    label: string;
    schema?: JsonSchema;
    uiSchema?: UiSchema;
    onChange?: (value: string) => void;
    loading?: boolean;
    retry?: () => void;
    readOnly?: boolean;
    objectOnly?: boolean;
    showErrors?: boolean;
}

export default function ValueForm({ text, label, schema, uiSchema, loading, retry, onChange, readOnly, objectOnly, showErrors }: Props) {
    const prefix = useId();
    const contract = useMemo(() => formContract(schema), [schema]);
    const readRegistry = useMemo(() => contract && readOnly ? { ...getDefaultRegistry(), rootSchema: contract.definition,
        schemaUtils: contract.utils, uiSchemaDefinitions: uiSchema?.['ui:definitions'], globalUiOptions: uiSchema?.['ui:globalOptions'] }
        : undefined, [contract, readOnly, uiSchema]);
    const parsed = useMemo(() => {
        if (!text.trim()) return { value: undefined };
        try { return { value: JSON.parse(text) }; } catch { return { incomplete: true }; }
    }, [text]);
    const context = useMemo(() => ({ label, objectOnly, contract, rowGutter: 0, colon: false }), [label, objectOnly, contract]);
    if (parsed.incomplete) return <p role="status">Finish the current entry in the JSON view to open it as a form. Your draft is kept there.</p>;
    if (!contract) return <>
        <div role="status">{loading ? 'Loading form…' : 'This form definition is unavailable.'}
            {!loading && retry && <Button size="small" onClick={retry}>Retry</Button>}</div>
        <ReadableValue value={parsed.value} />
    </>;
    if (readOnly) return <ReadableValue value={parsed.value} schema={contract.definition} contract={contract}
        uiSchema={uiSchema} registry={readRegistry} />;
    const resolved = contract.utils.retrieveSchema(contract.definition, parsed.value);
    const type = getSchemaType(resolved);
    const acceptsObject = !type || type === 'object' || (Array.isArray(resolved.type) && resolved.type.includes('object'));
    if (schema === false || (objectOnly && !acceptsObject)) {
        return <><p role="alert">{objectOnly ? 'Choose a form that accepts named fields.' : 'This form does not accept any answer.'}</p>
            <ReadableValue value={parsed.value} /></>;
    }
    const value = parsed.value === undefined ? initialFormValue(contract) : parsed.value;
    const issues = (showErrors || parsed.value !== undefined) ? contract.validate(value, uiSchema) : undefined;
    return <ConfigProvider componentSize="small">
        <Form schema={contract.definition} uiSchema={uiSchema} formData={value} initialFormData={value === null ? null : undefined}
            validator={contract.validator} idPrefix={prefix}
            fields={fields} templates={templates} formContext={context} experimental_defaultFormStateBehavior={defaults}
            tagName="div" noHtml5Validate noValidate showErrorList={false} extraErrors={issues?.errorSchema}
            onChange={(event, fieldId) => {
                // RJSF also reports defaults on mount and prop changes. Only field edits have an ID.
                if (fieldId && onChange) onChange(JSON.stringify(event.formData, null, 2) ?? '');
            }}>
            <span hidden />
        </Form>
    </ConfigProvider>;
}
