import React from 'react';
import { Tooltip } from '@kiao-dashboard-core';
import { SchemaValueSelect, useSchemaValues } from './SchemaValueSelect';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { ValueEditor } from './ValueEditor';
import formStyles from './value-form/ValueForm.module.css';
import styles from '../Hybridflow.module.css';

interface FlowNodeOutputSelectProps {
    outputType: string;
    onChange: (next: string) => void;
    disabled?: boolean;
}

export const FlowNodeOutputSelect: React.FC<FlowNodeOutputSelectProps> = ({ outputType, onChange, disabled }) => {
    const catalog = useSchemaValues();
    return (
        <>
            <Tooltip title="Choose an output schema. Return JSON in a final output block; successors read {{input.message}}.">
                <SchemaValueSelect
                    catalog={catalog}
                    className={styles.metaSelect}
                    aria-label="Output type"
                    untypedLabel="No output type"
                    unavailableLabel="Unavailable output schema"
                    data-testid="flow-node-output-type"
                    value={outputType}
                    disabled={disabled}
                    onChange={onChange}
                />
            </Tooltip>
            {catalog.loadFailed && <div role="alert">Could not load output types</div>}
        </>
    );
};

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
