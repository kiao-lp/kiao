import React from 'react';
import type { FlowNode } from '../boardContent';
import { acceptsPredecessor, chains, passesInput } from '../flowNodeType';
import { Tooltip } from '@kiao-dashboard-core';
import { SchemaValueSelect, useSchemaValues } from './SchemaValueSelect';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { ValueEditor } from './ValueEditor';
import formStyles from './value-form/ValueForm.module.css';
import styles from '../Hybridflow.module.css';

interface FlowNodeTypeSelectsProps {
    node: FlowNode;
    onChange: (field: 'inputType' | 'outputType', next: string) => void;
    disabled: boolean;
}

export function FlowNodeTypeSelects({ node, onChange, disabled }: FlowNodeTypeSelectsProps) {
    const catalog = useSchemaValues();
    const shared = passesInput(node.type);
    const select = (field: 'inputType' | 'outputType') => {
        const input = field === 'inputType';
        const direction = input ? 'input' : 'output';
        const name = input ? 'Input type' : 'Output type';
        const help = shared ? 'Changing this schema sets both types. The node passes its input on.'
            : input ? 'Choose the schema expected from the previous node.'
            : node.type === 'system-script' ? <>Print one fenced <strong>output</strong> block with matching JSON to stdout. Without a block the schema must accept the exit code object.</>
            : 'Choose the schema sent to the next node.';
        const value = node[field] ?? '';
        const selected = catalog.schemas.find(schema => schema.id === value);
        return (
            <Tooltip trigger={['hover', 'focus']} title={<><strong>{name}</strong><br />{help}
                {selected && <><br />{selected.boardName} / {selected.title || 'Untitled value'}</>}</>}>
                <SchemaValueSelect
                    catalog={catalog}
                    className={styles.dataTypeSelect}
                    aria-label={name}
                    untypedLabel={'No ' + direction + ' type'}
                    unavailableLabel={'Unavailable ' + direction + ' schema'}
                    data-testid={'flow-node-' + direction + '-type'}
                    prefix={value ? (input ? 'In' : 'Out') : undefined}
                    labelRender={({ label }) => selected ? selected.title || 'Untitled value' : label}
                    value={value}
                    disabled={disabled}
                    onChange={next => onChange(field, next)}
                />
            </Tooltip>
        );
    };
    return <>
        {acceptsPredecessor(node.type) && select('inputType')}
        {chains(node.type) && select('outputType')}
        {catalog.loadFailed && <div role="alert">Could not load schemas. Reopen the list to retry.</div>}
    </>;
}

export const FlowNodeResultValue: React.FC<{ output?: unknown; outputType?: string }> = ({ output, outputType }) => {
    const catalog = useSchemaValues(!!outputType);
    if (output === undefined) return null;
    const definition = catalog.definition(outputType);
    if (outputType) return <div className={formStyles.result} data-testid="flow-node-result">
        <ValueEditor key={outputType} typed readOnly label="Result" jsonLabel="Result JSON" value={JSON.stringify(output, null, 2)}
            schema={definition?.value as JsonSchema | undefined} uiSchema={definition?.uiSchema}
            retry={catalog.reload} loading={catalog.loading} />
    </div>;
    return (
        <details data-testid="flow-node-result">
            <summary>Result</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(output, null, 2)}</pre>
        </details>
    );
};
