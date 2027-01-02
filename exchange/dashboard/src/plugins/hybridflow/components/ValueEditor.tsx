import React, { useMemo, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { CodeOutlined, FormOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { lazyComponent } from '@kiao-dashboard-core';
import { CodeMirrorJsonEditor, type JsonSchema } from '@kiao-dashboard-kit/code-editor';
import styles from '../Hybridflow.module.css';
import formStyles from './value-form/ValueForm.module.css';

const ValueForm = lazyComponent(() => import('./value-form/ValueForm'));
const readOnlyChange = () => {};
export type ValueMode = 'form' | 'json';

export const ValueEditor: React.FC<{
    value: string;
    onChange?: (next: string) => void;
    error?: string;
    testId?: string;
    schema?: JsonSchema;
    uiSchema?: Record<string, unknown>;
    readOnly?: boolean;
    typed?: boolean;
    jsonLabel?: string;
    label?: string;
    objectOnly?: boolean;
    loading?: boolean;
    retry?: () => void;
    showErrors?: boolean;
    onModeChange?: (mode: ValueMode) => void;
}> = ({ value, onChange, error, testId, schema, uiSchema, readOnly, typed, label = 'Value', jsonLabel = 'Value JSON',
    objectOnly, loading, retry, showErrors, onModeChange }) => {
    const [mode, setMode] = useState<ValueMode>('form');
    const extensions = useMemo(() => [
        EditorView.contentAttributes.of({ 'aria-label': jsonLabel }),
        EditorView.editable.of(!readOnly),
    ], [jsonLabel, readOnly]);
    const json = <CodeMirrorJsonEditor value={value} onChange={onChange ?? readOnlyChange} extensions={extensions} schema={schema} readOnly={readOnly} />;
    const switchMode = (next: ValueMode) => { setMode(next); onModeChange?.(next); };
    return <>
        <div className={styles.panelEditor + (typed ? ' ' + formStyles.frame : '')} data-testid={testId}>
            {typed ? <>
                <div className={mode === 'form' ? formStyles.body + ' ' + formStyles.formBody : formStyles.body}>
                    {mode === 'json' ? json : <ValueForm text={value} onChange={onChange} label={label} schema={schema} uiSchema={uiSchema}
                        readOnly={readOnly} objectOnly={objectOnly} loading={loading} retry={retry} showErrors={showErrors} />}
                </div>
                <div role="group" aria-label="Value view" className={formStyles.toolbar}>
                    <Button size="small" type="text" icon={<FormOutlined aria-hidden />} aria-pressed={mode === 'form'} onClick={() => switchMode('form')}>Form</Button>
                    <Button size="small" type="text" icon={<CodeOutlined aria-hidden />} aria-pressed={mode === 'json'} onClick={() => switchMode('json')}>JSON</Button>
                </div>
            </> : json}
        </div>
        {error && <div role="alert" data-testid={testId && testId + '-error'}>{error}</div>}
    </>;
};
