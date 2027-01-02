import React, { useEffect, useRef, useState } from 'react';
import { Button, Input } from 'antd';
import { useDashboardConfig, CentralPanelControls, ConfiguredMarkdown, useCentralStack } from '@kiao-dashboard-core';
import { ZoomControl } from '@kiao-dashboard-kit/zoom-control';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { useHybridflow } from '../Hybridflow-ctx';
import { flowNodeInput, hasWork, isRunnable, type BoardContent, type FlowNode } from '../boardContent';
import { canPlay } from '../flowNodeStatus';
import { isManualTask } from '../flowNodeType';
import { defaultChainRunName, usePlayFlowNode } from '../usePlayFlowNode';
import { renderNodeContext, roleValues } from '../nodeContext';
import { BOARD_TAB_ID } from '../constants';
import { ValueEditor, type ValueMode } from './ValueEditor';
import { useSchemaValues } from './SchemaValueSelect';
import styles from '../Hybridflow.module.css';

export const WorkOnTaskHost: React.FC = () => {
    const { content, working, setWorking } = useHybridflow();
    const { push, close } = useCentralStack();
    const openId = React.useRef<string | null>(null);

    useEffect(() => {
        if (openId.current && openId.current !== working) close(workPanelId(openId.current));
        openId.current = working;
        if (!working) return;
        const flowNode = content?.flowNodes.find(node => node.id === working);
        if (!flowNode) return;
        push({
            id: workPanelId(working),
            host: BOARD_TAB_ID,
            label: flowNode.title || 'Work on task',
            closeLabel: 'Close',
            onClose: () => setWorking(null),
            content: <WorkOnTask flowNodeId={working} />,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [working]);

    useEffect(() => () => { if (openId.current) close(workPanelId(openId.current)); }, [close]);
    return null;
};

export const workPanelId = (flowNodeId: string): string => `work-on-task-${flowNodeId}`;

export const parseHumanOutput = (text: string, outputType: string): { value: unknown } | { error: string } => {
    if (!outputType) return { value: text };
    try {
        return { value: JSON.parse(text) as unknown };
    } catch {
        return { error: 'Invalid JSON' };
    }
};

export const successorToTodo = (content: BoardContent, flowNode: FlowNode): string | null => {
    const nextId = flowNode.onSuccess.flowNode;
    if (flowNode.archived || !nextId) return null;
    const next = content.flowNodes.find(node => node.id === nextId);
    if (!next || next.archived || !isManualTask(next.type)) return null;
    if (next.status === 'todo' || next.status === 'running') return null;
    return next.id;
};

export const successorToPlay = (content: BoardContent, flowNode: FlowNode): string | null => {
    const next = content.flowNodes.find(node => node.id === flowNode.onSuccess.flowNode);
    if (flowNode.archived || !next || !isRunnable(next, content) || !hasWork(next)) return null;
    const playType = next.type === 'scheduler' ? next.type : undefined;
    return canPlay(next.status, playType) || (next.type === 'exclusive-gateway' && next.status === 'running') ? next.id : null;
};

export const WorkOnTask: React.FC<{ flowNodeId: string }> = ({ flowNodeId }) => {
    const { board, content, editFlowNode, setWorking } = useHybridflow();
    const play = usePlayFlowNode();
    const { chatEnabled: chatAvailable } = useDashboardConfig();
    const flowNode = content?.flowNodes.find(node => node.id === flowNodeId) ?? null;
    const typed = !!flowNode?.outputType;
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const catalog = useSchemaValues(typed);
    const mode = useRef<ValueMode>('form');
    const [showErrors, setShowErrors] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const submittingTask = useRef(false);
    const mounted = useRef(false);
    const [zoom, setZoom] = useState(1);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        mode.current = 'form';
        setShowErrors(false);
        setError('');
    }, [flowNodeId, flowNode?.outputType]);

    useEffect(() => {
        if (!flowNode) return;
        if (flowNode.output === undefined) {
            setText('');
        } else if (flowNode.outputType) {
            setText(JSON.stringify(flowNode.output, null, 2));
        } else {
            setText(typeof flowNode.output === 'string' ? flowNode.output : JSON.stringify(flowNode.output, null, 2));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [flowNodeId]);

    if (!flowNode || !content) {
        return <div className={styles.panelHint}>Task not found.</div>;
    }

    const definition = catalog.definition(flowNode.outputType);
    const schema = definition?.value as JsonSchema | undefined;
    const loadingSchema = typed && catalog.loading;
    const context = {
        board,
        input: flowNodeInput(content, flowNode),
        workflow: content.workflows.find(item => item.id === flowNode.workflow),
        roles: roleValues(content.flowNodes),
    };

    const submit = async () => {
        if (submittingTask.current || loadingSchema) return;
        submittingTask.current = true;
        setError('');
        try {
            let parsed = parseHumanOutput(text, flowNode.outputType ?? '');
            if (typed) {
                const { formContract, initialFormValue } = await import('./value-form/validation');
                const contract = formContract(schema);
                if (!contract) {
                    setError('The form definition is unavailable. Retry loading it before submitting.');
                    return;
                }
                if (!text.trim() && mode.current === 'form') parsed = { value: initialFormValue(contract) };
                setShowErrors(true);
                if ('value' in parsed) {
                    const problem = contract.validate(parsed.value).errors[0];
                    if (problem || parsed.value === undefined) {
                        setError(problem && mode.current === 'form'
                            ? 'Complete the highlighted fields before submitting.' : problem?.message || 'Choose an answer before submitting.');
                        return;
                    }
                }
            }
            if ('error' in parsed) {
                setError(parsed.error);
                return;
            }
            setSubmitting(true);
            const saved = await editFlowNode(flowNode.id, { output: parsed.value, status: 'done' });
            if (!saved) {
                setError('The task could not be saved. Please submit again.');
                return;
            }
            const nextId = successorToTodo(content, flowNode);
            if (nextId && !await editFlowNode(nextId, { status: 'todo' })) {
                setError('The next task could not be updated. Please submit again.');
                return;
            }
            const playable = successorToPlay(content, flowNode);
            if (chatAvailable && playable) {
                const next = content.flowNodes.find(node => node.id === playable);
                if (next?.type === 'exclusive-gateway') play.play(playable, defaultChainRunName(), true, flowNode.id);
                else if (!play.runOn(playable)) play.play(playable, defaultChainRunName(), true);
            }
            if (mounted.current) setWorking(null);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            submittingTask.current = false;
            setSubmitting(false);
        }
    };

    return (
        <div className={styles.panel} data-testid="work-on-task">
            <CentralPanelControls>
                <ZoomControl zoom={zoom} onZoomChange={setZoom} />
            </CentralPanelControls>
            <div className={styles.workContent} style={{ zoom }} data-testid="work-on-task-content">
                <div>{renderNodeContext(flowNode.title, context) || 'Untitled'}</div>
                {flowNode.body
                    ? <ConfiguredMarkdown documentFolder="">{renderNodeContext(flowNode.body, context)}</ConfiguredMarkdown>
                    : null}
                {flowNode.criteria.length > 0 && (
                    <ul data-testid="work-on-task-criteria">
                        {flowNode.criteria.map(criterion => <li key={criterion.id}>{renderNodeContext(criterion.text, context)}</li>)}
                    </ul>
                )}
                {typed ? (
                    <ValueEditor key={flowNode.id + '/' + flowNode.outputType} typed label="Output" jsonLabel="Output JSON"
                        value={text}
                        onChange={next => { setText(next); setError(''); }}
                        onModeChange={next => { mode.current = next; }}
                        showErrors={showErrors}
                        testId="work-on-task-output"
                        schema={schema} uiSchema={definition?.uiSchema} loading={loadingSchema} retry={catalog.reload}
                        readOnly={submitting}
                    />
                ) : (
                    <Input.TextArea
                        value={text}
                        onChange={event => setText(event.target.value)}
                        aria-label="Output"
                        data-testid="work-on-task-output"
                        disabled={submitting}
                        autoSize={{ minRows: 6 }}
                    />
                )}
                {error && <div role="alert" data-testid="work-on-task-error">{error}</div>}
            </div>
            <Button
                type="primary"
                aria-label="Submit"
                disabled={submitting || loadingSchema}
                loading={submitting || loadingSchema}
                aria-busy={submitting || loadingSchema}
                onClick={() => void submit()}
                data-testid="work-on-task-submit"
            >
                {loadingSchema ? 'Loading output schema…' : 'Submit'}
            </Button>
        </div>
    );
};
