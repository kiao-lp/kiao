import React, { useEffect, useId, useState } from 'react';
import { Input, Select } from 'antd';
import { CloseOutlined, FieldTimeOutlined, PlusOutlined } from '@ant-design/icons';
import { EditorView } from '@codemirror/view';
import { CommitInput, IconButton, saveOnKeyDown, Tooltip } from '@kiao-dashboard-core';
import { CodeMirrorCodeEditor } from '@kiao-dashboard-kit/code-editor';
import type { FlowNode } from '../boardContent';
import type { FlowNodeEdit } from '../boardOps';
import {
    isEnvironmentName, isScriptTimeout, MAX_SCRIPT_TIMEOUT_SECONDS, readSystemScript, SCRIPT_TYPES, type ScriptType,
} from '../flowNodeSystemScript';
import type { NodeContext } from '../nodeContext';
import { ContainerProfileSelect } from './ContainerProfileSelect';
import { RequiredMark, TaskFolderInput } from './FlowNodeControls';
import styles from '../Hybridflow.module.css';

interface Props {
    node: FlowNode;
    onChange: (edit: FlowNodeEdit) => void;
}

const languages = Object.entries(SCRIPT_TYPES).map(([value, { label }]) => ({ value, label, title: '' }));
const sourceExtensions = [EditorView.contentAttributes.of({ 'aria-label': 'Script source', 'aria-required': 'true' })];

export function ScriptSpec({ node, onChange, context, flush, runner }: Props & { runner: React.ReactNode; context?: NodeContext; flush: () => void }) {
    const { scriptType, script, workingFolder, timeoutSeconds } = readSystemScript(node);
    const { path, placeholder } = SCRIPT_TYPES[scriptType];
    const [draft, setDraft] = useState(String(timeoutSeconds));
    useEffect(() => setDraft(String(timeoutSeconds)), [timeoutSeconds]);
    const timeout = Number(draft);
    const invalid = !isScriptTimeout(timeout);
    const errorId = useId();

    return <>
        <div className={`${styles.metaRow} kiao-form-row`}>
            <Tooltip title={<><strong>Script type</strong>: Choose the interpreter. Changing it keeps your code.<RequiredMark /></>}
                trigger={['hover', 'focus']}>
                <Select<ScriptType> size="small" className={styles.scriptType} aria-label="Script type" aria-required
                    value={scriptType} options={languages} popupMatchSelectWidth={false}
                    onChange={scriptType => onChange({ scriptType })} />
            </Tooltip>
            <ContainerProfileSelect scriptType={scriptType} value={node.containerProfile}
                onChange={containerProfile => onChange({ containerProfile })} />
        </div>
        <div className={`${styles.specLocation} kiao-form-row`}>
            {runner}
            <TaskFolderInput settings={{ folder: workingFolder }} required={false} context={context}
                onChange={({ folder }) => onChange({ workingFolder: folder ?? '' })} />
            <Tooltip title={<><strong>Timeout (seconds)</strong>: Stop the script after this many seconds.<RequiredMark /></>}
                trigger={['hover', 'focus']}>
                <CommitInput
                    className={styles.scriptTimeout} aria-label="Timeout (seconds)" required
                    prefix={<FieldTimeOutlined aria-hidden />} suffix="s"
                    type="number" min={1} max={MAX_SCRIPT_TIMEOUT_SECONDS} step={1} value={draft}
                    status={invalid ? 'error' : undefined} aria-invalid={invalid}
                    aria-describedby={invalid ? errorId : undefined} onDraftChange={setDraft}
                    onCancel={() => setDraft(String(timeoutSeconds))}
                    onCommit={() => {
                        if (!invalid && timeout !== timeoutSeconds) onChange({ timeoutSeconds: timeout });
                    }}
                    blurOnEnter
                />
            </Tooltip>
        </div>
        {invalid && <span id={errorId} role="alert">Enter a whole number from 1 to {MAX_SCRIPT_TIMEOUT_SECONDS}.</span>}
        <Tooltip title={<><strong>Script source</strong>: {placeholder}<RequiredMark /></>} trigger={['hover', 'focus']}>
            <div className={`${styles.panelEditor} ${styles.scriptSource}`} onKeyDown={event => saveOnKeyDown(event, flush)}>
                <CodeMirrorCodeEditor path={path} placeholder={placeholder} extensions={sourceExtensions}
                    value={script} onChange={script => onChange({ script })} />
            </div>
        </Tooltip>
    </>;
}

export function ScriptEnvironment({ node, onChange }: Props) {
    const { environment = {} } = node;
    const id = useId();
    const [draft, setDraft] = useState('');
    const name = draft.trim();
    const error = !name ? undefined : !isEnvironmentName(name)
        ? 'Use letters, digits and underscores. Start with a letter or underscore.'
        : Object.hasOwn(environment, name) ? 'This variable already exists.' : undefined;
    const add = () => {
        if (!name || error) return;
        onChange({ environment: { ...environment, [name]: '' } });
        setDraft('');
    };

    return (
        <section className="kiao-form-stack" aria-label="Environment variables">
            {Object.entries(environment).map(([key, value]) => (
                <div key={key} className={styles.scriptVariable}>
                    <label htmlFor={`${id}-value-${key}`}>{key}</label>
                    <Tooltip title={<><strong>Variable value</strong>: Use text or a reference such as <code>{'{{board.key}}'}</code>, <code>{'{{workflow.key}}'}</code> or <code>{'{{credential.PROJECT.NAME.secret}}'}</code>.</>} trigger={['hover', 'focus']}>
                        <Input.TextArea id={`${id}-value-${key}`} size="small" className="kiao-form-autosize"
                            placeholder="Value or reference" value={value} autoSize spellCheck={false}
                            onChange={event => onChange({ environment: { ...environment, [key]: event.target.value } })} />
                    </Tooltip>
                    <IconButton label={`Remove ${key}`} tooltip={<strong>Remove variable</strong>} icon={<CloseOutlined />} onClick={() => {
                        const next = { ...environment };
                        delete next[key];
                        onChange({ environment: next });
                    }} />
                </div>
            ))}
            <div className={styles.scriptVariable}>
                <Tooltip title={<><strong>Environment variable name</strong>: Press Enter to add it, then enter its value or a credential reference.</>} trigger={['hover', 'focus']}>
                    <Input size="small" aria-label="Environment variable name" placeholder="Environment variable name" value={draft}
                        status={error ? 'error' : undefined} aria-invalid={!!error} aria-describedby={error ? id : undefined}
                        onPressEnter={add} onChange={event => setDraft(event.target.value)} />
                </Tooltip>
                <IconButton label="Add variable" tooltip icon={<PlusOutlined />} disabled={!name || !!error} onClick={add} />
            </div>
            {error && <span id={id} role="alert">{error}</span>}
        </section>
    );
}

const exitCodes = Array.from({ length: 256 }, (_, code) => ({ value: String(code), label: String(code), title: '' }));

// A script has one successor. Each selected code routes to that same node.
export function ScriptRoutes({ node, onChange }: Props) {
    const [flowNode] = node.onSuccess.flowNodes;
    if (!flowNode) return null;
    return (
        <Tooltip title={<><strong>Exit codes</strong>: Follow the link for the selected codes. An empty selection uses <strong>0</strong>.</>} trigger={['hover', 'focus']}>
            <Select<string[]> size="small" mode="multiple" aria-label="Exit codes" placeholder="Exit codes (default 0)"
                maxTagCount="responsive" allowClear showSearch={{ optionFilterProp: 'label' }} options={exitCodes}
                value={(node.routes ?? []).map(route => String(Number(route.condition)))}
                onChange={codes => onChange({ routes: codes.map(condition => ({ condition, flowNode })) })} />
        </Tooltip>
    );
}
