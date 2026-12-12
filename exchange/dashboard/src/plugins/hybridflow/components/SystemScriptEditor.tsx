import React, { useEffect, useId, useState } from 'react';
import { Button, Input, Select } from 'antd';
import { CloseOutlined, PlusOutlined } from '@ant-design/icons';
import { CommitInput, IconButton } from '@kiao-dashboard-core';
import type { BoardContent, FlowNode } from '../boardContent';
import type { FlowNodeEdit } from '../boardOps';
import { isEnvironmentName, isScriptTimeout, MAX_SCRIPT_TIMEOUT_SECONDS, readSystemScript } from '../flowNodeSystemScript';
import type { FlowNodeRoute } from '../service/types';
import { ContainerProfileSelect } from './ContainerProfileSelect';
import { TaskFolderInput } from './FlowNodeControls';
import styles from '../Hybridflow.module.css';

interface Props {
    node: FlowNode;
    onChange: (edit: FlowNodeEdit) => void;
}

export const SystemScriptEditor: React.FC<Props> = ({ node, onChange }) => {
    const id = useId();
    const { script, workingFolder, timeoutSeconds, environment } = readSystemScript(node);
    const [draft, setDraft] = useState(String(timeoutSeconds));
    useEffect(() => setDraft(String(timeoutSeconds)), [timeoutSeconds]);
    const timeout = Number(draft);
    const invalid = !isScriptTimeout(timeout);

    return (
        <div className={styles.meta}>
            <ContainerProfileSelect value={node.containerProfile} onChange={containerProfile => onChange({ containerProfile })} />
            <TaskFolderInput settings={{ folder: workingFolder }} required={false}
                onChange={({ folder }) => onChange({ workingFolder: folder ?? '' })} />
            <label htmlFor={`${id}-source`}>Shell script</label>
            <Input.TextArea
                id={`${id}-source`}
                value={script}
                autoSize={{ minRows: 5, maxRows: 18 }}
                spellCheck={false}
                onChange={event => onChange({ script: event.target.value })}
            />
            <label htmlFor={`${id}-timeout`}>Timeout (seconds)</label>
            <CommitInput
                id={`${id}-timeout`}
                type="number"
                min={1}
                max={MAX_SCRIPT_TIMEOUT_SECONDS}
                step={1}
                value={draft}
                status={invalid ? 'error' : undefined}
                aria-invalid={invalid}
                onDraftChange={setDraft}
                onCommit={() => {
                    if (!invalid && timeout !== timeoutSeconds) onChange({ timeoutSeconds: timeout });
                }}
                blurOnEnter
            />
            {invalid && <span role="alert">Enter a whole number from 1 to {MAX_SCRIPT_TIMEOUT_SECONDS}.</span>}
            <ScriptEnvironment environment={environment ?? {}} onChange={environment => onChange({ environment })} />
        </div>
    );
};

const ScriptEnvironment: React.FC<{
    environment: Record<string, string>;
    onChange: (environment: Record<string, string>) => void;
}> = ({ environment, onChange }) => {
    const id = useId();
    const [draft, setDraft] = useState('');
    const name = draft.trim();
    const error = !name ? undefined : !isEnvironmentName(name)
        ? 'Use letters, digits and underscores. Start with a letter or underscore.'
        : Object.hasOwn(environment, name) ? 'This variable already exists.' : undefined;
    const add = () => {
        if (!name || error) return;
        onChange({ ...environment, [name]: '' });
        setDraft('');
    };

    return (
        <section className={styles.meta} aria-labelledby={`${id}-environment`}>
            <span id={`${id}-environment`}>Environment variables</span>
            <span className={styles.scriptVariableHelp}>
                For an owner-authorized project secret, use <code>{'{{credential.PROJECT.NAME.secret}}'}</code>.
                {' '}Values can also use <code>{'{{board.key}}'}</code> and <code>{'{{workflow.key}}'}</code>.
            </span>
            {Object.entries(environment).map(([name, value]) => (
                <React.Fragment key={name}>
                    <label htmlFor={`${id}-value-${name}`} className={styles.scriptVariableName}>{name}</label>
                    <div className={styles.metaRow}>
                        <Input.TextArea id={`${id}-value-${name}`} value={value} autoSize={{ maxRows: 4 }} spellCheck={false}
                            onChange={event => onChange({ ...environment, [name]: event.target.value })} />
                        <IconButton label={`Remove ${name}`} icon={<CloseOutlined />} onClick={() => {
                            const next = { ...environment };
                            delete next[name];
                            onChange(next);
                        }} />
                    </div>
                </React.Fragment>
            ))}
            <div className={styles.metaRow}>
                <Input size="small" aria-label="Environment variable name" placeholder="VARIABLE_NAME" value={draft}
                    status={error ? 'error' : undefined} aria-invalid={!!error} onPressEnter={add}
                    onChange={event => setDraft(event.target.value)} />
                <Button size="small" icon={<PlusOutlined />} disabled={!name || !!error} onClick={add}>Add variable</Button>
            </div>
            {error && <span role="alert">{error}</span>}
        </section>
    );
};

const exitCodes = Array.from({ length: 256 }, (_, value) => ({ value, label: String(value) }));

export const SystemScriptRoutes: React.FC<Props & { content: BoardContent }> = ({ node, content, onChange }) => {
    const routes = node.routes ?? [];
    const successors = node.onSuccess.flowNodes.flatMap(id => {
        const target = content.flowNodes.find(candidate => candidate.id === id && !candidate.archived);
        return target ? [{ value: id, label: target.title || 'Untitled' }] : [];
    });
    const used = new Set(routes.map(route => Number(route.condition)));
    const available = exitCodes.filter(code => !used.has(code.value));
    const edit = (index: number, patch: Partial<FlowNodeRoute>) =>
        onChange({ routes: routes.map((route, i) => i === index ? { ...route, ...patch } : route) });

    return (
        <section aria-label="Exit code routes" className={styles.exclusiveGatewayRoutes}>
            {successors.length === 0 && <div className={styles.exclusiveGatewayRouteHelp}>Link a successor to add exit code routes.</div>}
            {successors.length === 1 && routes.length === 0 && (
                <div className={styles.exclusiveGatewayRouteHelp}>Exit code 0 follows the linked successor.</div>
            )}
            {successors.length > 1 && routes.length === 0 && (
                <div className={styles.exclusiveGatewayRouteHelp}>Choose one successor to repair these links.</div>
            )}
            {routes.map((route, index) => (
                <div key={index} className={`${styles.exclusiveGatewayRoute} ${styles.exitCodeRoute}`}>
                    <div className={styles.exclusiveGatewayRouteFields}>
                        <Select<number>
                            size="small"
                            aria-label={`Exit code for route ${index + 1}`}
                            value={Number(route.condition)}
                            showSearch={{ optionFilterProp: 'label' }}
                            options={exitCodes.filter(code => code.value === Number(route.condition) || !used.has(code.value))}
                            onChange={code => edit(index, { condition: String(code) })}
                        />
                        <Select<string>
                            size="small"
                            aria-label={`Route ${index + 1} successor`}
                            value={route.flowNode}
                            labelRender={({ label }) => label ?? 'Unavailable successor'}
                            options={successors}
                            onChange={flowNode => edit(index, { flowNode })}
                        />
                    </div>
                    <IconButton
                        label={`Remove exit code route ${index + 1}`}
                        icon={<CloseOutlined />}
                        onClick={() => onChange({ routes: routes.filter((_, i) => i !== index) })}
                    />
                </div>
            ))}
            <Button
                size="small"
                icon={<PlusOutlined />}
                disabled={successors.length !== 1 || available.length === 0}
                onClick={() => onChange({ routes: [...routes, { condition: available[0].label, flowNode: successors[0].value }] })}
            >
                Add exit code route
            </Button>
        </section>
    );
};
