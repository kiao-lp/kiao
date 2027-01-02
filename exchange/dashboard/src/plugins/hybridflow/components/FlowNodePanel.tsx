import React, { useEffect, useRef } from 'react';
import { Checkbox, Input, Tabs, type InputRef } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { InboxOutlined } from '@ant-design/icons';
import { CommitInput, IconButton, Tooltip, useDashboardConfig, extractName, markdownLinkDropHandlers, parentPath, saveOnKeyDown, ConfiguredMarkdown, VoiceInputButton } from '@kiao-dashboard-core';
import { ImagePasteModal, MarkdownEditorBody, MarkdownEditorToolbar, useImagePaste, useLocalMarkdownEditorControls } from '@kiao-dashboard-kit/markdown-editor';
import { flowNodeInput } from '../boardContent';
import { hasContextReference, renderNodeContext, roleValues } from '../nodeContext';
import { chains, hasRoutes, isDisplay, isForAgent, isManualTask, isTask } from '../flowNodeType';
import { canEditRepeatability, statusesFor } from '../flowNodeStatus';
import { boardFolder } from '../boardRoute';
import { useHybridflow } from '../Hybridflow-ctx';
import { useFlowNodeEditing } from '../FlowNodeEditing-ctx';
import { useRunners } from '../Runners-ctx';
import { useFlowNodeArchive } from '../useFlowNodeArchive';
import { ComplexitySelect, TaskFolderInput, RunnerSelect, STATUS_HELP, SuccessCriteriaEditor, TagsControl, ValueTypeSelect } from './FlowNodeControls';
import { StatusMenu } from './StatusMenu';
import { resolvedValueDefinition, VALUE_TYPE_JSON_SCHEMA } from '../valueType';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { FlowNodeMetaEditor } from './FlowNodeMetaEditor';
import { TaskTerminals } from '../terminals/TerminalSessions';
import { LinkedConversations } from './LinkedConversations';
import { FlowNodeSuccessEditor } from './FlowNodeSuccessEditor';
import { CallTaskEditor } from './CallTaskEditor';
import { HarnessUsageEditor } from './HarnessUsageEditor';
import { ExclusiveGatewayRoutes } from './ExclusiveGatewayRoutes';
import { LimiterEditor } from './LimiterEditor';
import { ScriptSpec, ScriptEnvironment, ScriptRoutes } from './SystemScriptEditor';
import { RoleEditor } from './RoleEditor';
import { DescriptionTemplateEditor } from './DescriptionTemplateEditor';
import { DescriptionTemplateSwitch } from './DescriptionTemplateSwitch';
import { ValueEditor } from './ValueEditor';
import { FlowNodeCosts } from './FlowNodeCosts';
import { FlowNodeAuditLog } from './FlowNodeAuditLog';
import { TaskExecutions } from './TaskExecutions';
import { FlowNodeTests } from './FlowNodeTests';
import { FlowNodeTypeSelects, FlowNodeResultValue } from './FlowNodeOutput';
import { TaskDescriptionButton } from './TaskDescriptionPanel';
import styles from '../Hybridflow.module.css';

const uiObjectSchema: JsonSchema = { type: 'object' };

/** A block on lines of its own, at the caret of a plain text box. */
const blockAtCaret = (box: HTMLTextAreaElement | null, value: string, block: string) => {
    const at = Math.min(box?.selectionStart ?? value.length, value.length);
    const to = Math.min(box?.selectionEnd ?? at, value.length);
    const before = value.slice(0, at);
    const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    return { value: `${before}${lead}${block}${value.slice(to)}`, caret: at + lead.length + block.length };
};

/** Edits the selected node and shows its status history. */
export const FlowNodePanel: React.FC = () => {
    const {
        board, content, handle, openingId, selectedFlowNode, titleCaret, takeTitleCaret, editFlowNode, reloadBoard, waitForBoardWrites,
    } = useHybridflow();
    const {
        readOnly, title, body, note, valueText, valueError, uiSchemaText, uiSchemaError, editUiSchemaText, editTitle, editBody, editNote, editValueText, editValueType, editDataType,
        editTags, editCriteria, editComplexity,
        editMeta, editSchedule, editSuccess, editStatus,
    } = useFlowNodeEditing();
    const { runners } = useRunners();
    const { chatEnabled: harnessAvailable } = useDashboardConfig();
    const archiveFlowNodes = useFlowNodeArchive();

    const titleRef = useRef<InputRef>(null);
    const descriptionRef = useRef<TextAreaRef>(null);

    const noteControls = useLocalMarkdownEditorControls({ defaultShowPreview: false });

    const flowNode = selectedFlowNode?.flowNode ?? null;
    const task = flowNode !== null && isTask(flowNode.type);

    const insertImage = (snippet: string) => {
        if (readOnly) return;
        const box = descriptionRef.current?.resizableTextArea?.textArea ?? null;
        const held = blockAtCaret(box, body, snippet);
        editBody(held.value);
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
                box?.focus();
                box?.setSelectionRange(held.caret, held.caret);
            });
        }
    };

    const imagePaste = useImagePaste('tmp', handle || 'flowNode', insertImage, true);

    useEffect(() => {
        if (!flowNode || titleCaret !== flowNode.id) return;
        takeTitleCaret();
        titleRef.current?.focus();
    }, [flowNode, titleCaret, takeTitleCaret]);

    if (!selectedFlowNode || !flowNode || !content) {
        return <div className={styles.panelHint}>Select a node on the board to edit it.</div>;
    }

    const definition = resolvedValueDefinition(content, flowNode);
    const aiTask = isForAgent(flowNode.type);
    const multiPartTemplate = task && flowNode.multiPartTemplate;
    const call = flowNode.type === 'call';
    const script = flowNode.type === 'system-script';
    const repeatabilityConfigurable = canEditRepeatability(flowNode.type);
    const repeatabilityLocked = !repeatabilityConfigurable || !!flowNode.run;
    const hasResult = task || script;
    const { output } = flowNode;
    const hasScriptResult = script && !!flowNode.outputType && output !== undefined;
    const result = output === undefined
        ? <div className={styles.panelHint}>No result yet.</div>
        : script && !flowNode.outputType && output && typeof output === 'object' && 'exitCode' in output && typeof output.exitCode === 'number'
            ? <strong>Exit code {output.exitCode}</strong>
            : <FlowNodeResultValue output={output} outputType={flowNode.outputType} />;
    const actions = (
        <div className={styles.panelHeader}>
            {!isDisplay(flowNode.type) && (
                <>
                    <StatusMenu status={flowNode.status} label="Status" statuses={statusesFor(flowNode.type)}
                        help={script ? 'Play the script again to retry after an error or interruption.' : STATUS_HELP}
                        testId="flow-node-status" onChange={editStatus} />
                    <Tooltip title={<><strong>Repeatable</strong>: {repeatabilityConfigurable
                        ? <>Return to <strong>Ready</strong> after a successful execution.</>
                        : <>This node returns to <strong>Ready</strong> after every successful execution.</>}</>}
                        trigger={['hover', 'focus']}>
                        <span tabIndex={repeatabilityLocked ? 0 : undefined}>
                            <Checkbox aria-label="Repeatable" checked={flowNode.repeatable} disabled={repeatabilityLocked}
                                onChange={event => editFlowNode(flowNode.id, { repeatable: event.target.checked })} />
                        </span>
                    </Tooltip>
                </>
            )}
            {task && (
                <DescriptionTemplateSwitch
                    key={`${openingId}/${flowNode.id}`}
                    body={body} checked={multiPartTemplate} disabled={readOnly}
                    onChange={edit => editFlowNode(flowNode.id, edit)}
                />
            )}
            <IconButton
                label="Archive node"
                tooltip={<><strong>Archive node</strong>: Remove the card from the canvas and keep it in the archive.</>}
                icon={<InboxOutlined />}
                data-testid="archive-flow-node"
                onClick={() => archiveFlowNodes([flowNode.id])}
            />
        </div>
    );

    const titleLabel = flowNode.type === 'role' ? 'Role name' : 'Flow node title';
    const titleInput = (
        <Tooltip title={<strong>{titleLabel}</strong>} trigger={['hover', 'focus']}>
            <Input
                ref={titleRef}
                size="small"
                className={styles.panelTitle}
                value={title}
                placeholder={titleLabel}
                aria-label={titleLabel}
                data-testid="flow-node-title"
                onChange={event => editTitle(event.target.value)}
            />
        </Tooltip>
    );

    const usageEvent = flowNode.type === 'harness-usage';
    const endEvent = flowNode.type === 'end';
    const runnerSelect = (
        <RunnerSelect settings={flowNode.settings} runners={runners} onChange={editMeta}
            disabled={readOnly || flowNode.scheduleActive} startup={flowNode.type === 'kiao-ready'} />
    );
    const dataTypes = (
        <div className="kiao-form-row">
            <FlowNodeTypeSelects node={flowNode} onChange={editDataType} disabled={readOnly} />
            {task && <TaskDescriptionButton flowNodeId={flowNode.id} boardId={board?.id} />}
            {task && !readOnly && !multiPartTemplate && <VoiceInputButton value={body} onChange={editBody} />}
        </div>
    );
    const options = (
        <>
            {endEvent && (
                <div className="kiao-form-row">
                    <Tooltip title="Permanently delete the workflow folder created by Start, including its contents." trigger={['hover', 'focus']}>
                        <Checkbox checked={flowNode.deleteWorkflowFolder === true} disabled={readOnly}
                            onChange={event => editFlowNode(flowNode.id, { deleteWorkflowFolder: event.target.checked })}>
                            Delete workflow folder
                        </Checkbox>
                    </Tooltip>
                </div>
            )}
            {((harnessAvailable && aiTask) || flowNode.type === 'scheduler') && (
                <FlowNodeMetaEditor
                    key={`meta/${flowNode.id}`}
                    type={flowNode.type}
                    settings={flowNode.settings}
                    at={flowNode.at}
                    duration={flowNode.duration}
                    containerProfile={flowNode.containerProfile}
                    onContainerProfileChange={containerProfile => editFlowNode(flowNode.id, { containerProfile })}
                    onChange={editMeta}
                    onSchedule={editSchedule}
                    readOnly={readOnly || flowNode.scheduleActive}
                    showFolder={!isTask(flowNode.type)}
                />
            )}
            {usageEvent && (
                <HarnessUsageEditor key={`harness-usage/${flowNode.id}`} condition={flowNode.harnessUsage} disabled={readOnly}
                    onChange={harnessUsage => editFlowNode(flowNode.id, { harnessUsage })} />
            )}
            {harnessAvailable && task && handle && (
                <LinkedConversations key={`conversations/${flowNode.id}`} handle={handle} node={flowNode} />
            )}
            {flowNode.type !== 'limiter' && (harnessAvailable || hasRoutes(flowNode.type) || usageEvent || flowNode.type === 'scheduler') && chains(flowNode.type) && (
                <FlowNodeSuccessEditor
                    success={flowNode.onSuccess}
                    content={content}
                    flowNodeId={flowNode.id}
                    type={flowNode.type}
                    settings={flowNode.settings}
                    onChange={editSuccess}
                    readOnly={readOnly}
                />
            )}
            {flowNode.type === 'exclusive-gateway' && (
                <ExclusiveGatewayRoutes
                    key={`routes/${flowNode.id}`}
                    node={flowNode}
                    content={content}
                    readOnly={readOnly}
                    onChange={routes => editFlowNode(flowNode.id, { routes })}
                    onLabelsChange={branchLabels => editFlowNode(flowNode.id, { branchLabels })}
                />
            )}
            {script && <>
                <ScriptRoutes node={flowNode} onChange={edit => editFlowNode(flowNode.id, edit)} />
                <ScriptEnvironment node={flowNode} onChange={edit => editFlowNode(flowNode.id, edit)} />
            </>}
            {flowNode.type === 'limiter' && (
                <LimiterEditor
                    key={`limiter/${flowNode.id}`}
                    node={flowNode}
                    content={content}
                    readOnly={readOnly}
                    onChange={edit => editFlowNode(flowNode.id, edit)}
                />
            )}

            {task && (
                <div className={`${styles.metaRow} kiao-form-row`}>
                    <ComplexitySelect complexity={flowNode.complexity} onChange={editComplexity} />
                </div>
            )}
            <TagsControl tags={flowNode.tags} onChange={editTags} singleLine={aiTask || script} />
            {handle && aiTask && <TaskExecutions handle={handle} id={flowNode.id} refreshKey={flowNode.status ?? ''} />}
        </>
    );

    const context = hasContextReference((script ? flowNode.workingFolder : flowNode.settings.folder) ?? '') || (readOnly && hasContextReference(body))
        ? {
            board,
            input: flowNodeInput(content, flowNode),
            workflow: content.workflows.find(item => item.id === flowNode.workflow),
            roles: roleValues(content.flowNodes),
        }
        : undefined;
    const spec = script ? (
        <>
            {titleInput}
            <ScriptSpec runner={runnerSelect} node={flowNode} context={context} onChange={edit => editFlowNode(flowNode.id, edit)}
                flush={() => { void waitForBoardWrites(); }} />
            {dataTypes}
        </>
    ) : (
        <>
            {titleInput}
            {call && <CallTaskEditor key={flowNode.id} options={flowNode.call} disabled={readOnly}
                onChange={call => editFlowNode(flowNode.id, { call })} />}
            {isManualTask(flowNode.type) && (
                <Tooltip title={<><strong>Assignee</strong>: Enter the <strong>name or role</strong> responsible for this task.</>} trigger={['hover', 'focus']}>
                    <CommitInput
                        key={`${board?.id}/${flowNode.id}`}
                        value={flowNode.assignee ?? ''}
                        placeholder="Assignee"
                        aria-label="Assignee"
                        readOnly={readOnly}
                        onCommit={value => {
                            const assignee = value.trim();
                            if (assignee !== (flowNode.assignee ?? '')) void editFlowNode(flowNode.id, { assignee });
                        }}
                    />
                </Tooltip>
            )}
            {harnessAvailable && !call && (
                <div className={`${styles.specLocation} kiao-form-row`}>
                    {aiTask && runnerSelect}
                    <TaskFolderInput
                        settings={flowNode.settings}
                        required={aiTask}
                        onChange={editMeta}
                        disabled={readOnly}
                        context={context}
                    />
                </div>
            )}
            <div
                className={multiPartTemplate && !readOnly
                    ? `${styles.panelEditor} ${styles.descriptionTemplate}` : styles.panelEditor}
                onPasteCapture={readOnly || multiPartTemplate ? undefined : imagePaste.onPasteCapture}
                onKeyDown={event => saveOnKeyDown(event, () => { void waitForBoardWrites(); })}
            >
                {readOnly ? (
                    <ConfiguredMarkdown className={styles.descriptionPreview} documentFolder="">
                        {context ? renderNodeContext(body, context) : body}
                    </ConfiguredMarkdown>
                ) : multiPartTemplate ? (
                    <DescriptionTemplateEditor body={body} onChange={editBody} />
                ) : (
                    <Input.TextArea
                        ref={descriptionRef}
                        className={styles.panelDescription}
                        style={{ height: '100%', resize: 'none' }}
                        variant="borderless"
                        value={body}
                        placeholder={call ? "Task description" : "What the task asks for"}
                        aria-label="Task description"
                        data-testid="panel-source"
                        onChange={event => editBody(event.target.value)}
                        {...markdownLinkDropHandlers(body, editBody)}
                    />
                )}
            </div>
            {dataTypes}
            {!call && <SuccessCriteriaEditor criteria={flowNode.criteria} onChange={editCriteria} readOnly={readOnly} />}
        </>
    );

    const singleView = flowNode.type === 'role' ? (
        <>
            {titleInput}
            <RoleEditor key={flowNode.id} node={flowNode} nodes={content.flowNodes}
                onChange={edit => editFlowNode(flowNode.id, edit)} />
        </>
    ) : flowNode.type === 'note' ? (
        <>
            <div className={styles.panelHeader}>
                <MarkdownEditorToolbar {...noteControls.toolbarProps} readOnly={readOnly} />
            </div>
            <div className={styles.panelEditor}>
                <MarkdownEditorBody key={flowNode.id} {...noteControls.bodyProps} ref={noteControls.editorRef}
                    value={note} onChange={readOnly ? undefined : editNote}
                    onSourceKeyDown={event => saveOnKeyDown(event, () => { void waitForBoardWrites(); })}
                    documentFolder="" imageFolder={handle ? boardFolder(handle) : ''} imageLinksFromRoot
                    imageDocumentName={handle || 'flowNode'} pdfTitle="Note" splitId="board-note" style={{ height: '100%' }} />
            </div>
        </>
    ) : flowNode.type === 'value' ? (
        <>
            <Input
                ref={titleRef}
                size="small"
                className={styles.panelTitle}
                value={title}
                placeholder="Value title"
                aria-label="Value title"
                data-testid="flow-node-title"
                onChange={event => editTitle(event.target.value)}
            />
            <div className={styles.metaRow}>
                <ValueTypeSelect
                    valueType={flowNode.valueType}
                    content={content}
                    flowNodeId={flowNode.id}
                    onChange={editValueType}
                />
            </div>
            {flowNode.valueType === VALUE_TYPE_JSON_SCHEMA ? (
                <Tabs key={flowNode.id} className={styles.nodeViews} size="small" defaultActiveKey="schema" items={[
                    { key: 'schema', label: 'JSON Schema', children: <div className={styles.panel}>
                        <ValueEditor value={valueText} onChange={editValueText} error={valueError} testId="flow-node-value"
                            schema={definition?.schema as JsonSchema} readOnly={readOnly} />
                    </div> },
                    { key: 'ui', label: 'UI Schema', children: <div className={styles.panel}>
                        <ValueEditor value={uiSchemaText} onChange={editUiSchemaText} error={uiSchemaError}
                            jsonLabel="UI Schema JSON" testId="flow-node-ui-schema" readOnly={readOnly} schema={uiObjectSchema} />
                    </div> },
                ]} />
            ) : (
                <ValueEditor
                    key={flowNode.id + '/' + flowNode.valueType}
                    typed={!!flowNode.valueType}
                    label={flowNode.title || 'Value'}
                    retry={() => void reloadBoard()}
                    value={valueText}
                    onChange={editValueText}
                    error={valueError}
                    testId="flow-node-value"
                    schema={definition?.schema as JsonSchema | undefined} uiSchema={definition?.uiSchema}
                />
            )}
        </>
    ) : (
        <>
            {titleInput}
            {(flowNode.type === 'start' || flowNode.type === 'scheduler') && (
                <div className="kiao-form-row">{runnerSelect}</div>
            )}
            {flowNode.type === 'kiao-ready' && (
                <div className="kiao-form-row">
                    <Tooltip title={<><strong>Enable Kiao Ready</strong>: Start this chain when the worker is ready after each restart.</>}
                        trigger={['hover', 'focus']}>
                        <Checkbox aria-label="Enable Kiao Ready" checked={flowNode.enabled === true} disabled={readOnly}
                            onChange={event => editFlowNode(flowNode.id, { enabled: event.target.checked })} />
                    </Tooltip>
                    {runnerSelect}
                </div>
            )}
            {dataTypes}
            {options}
        </>
    );

    const compact = !isDisplay(flowNode.type);
    return (
        <div className={`${styles.panel} ${styles.nodePanel}${compact ? ' kiao-compact-form' : ''}`} data-testid="flow-node-panel">
            <Tabs
                key={`${board?.id}/${flowNode.id}`}
                className={styles.nodeViews}
                size="small"
                defaultActiveKey="spec"
                tabBarExtraContent={actions}
                items={[
                    {
                        key: 'spec', label: 'Spec',
                        children: <div className={`${styles.panel}${compact ? ' kiao-form-stack' : ''}`}>
                            {hasResult ? spec : singleView}
                        </div>,
                    },
                    ...(hasResult ? [
                        { key: 'options', label: 'Options', children: <div className={`${styles.panel} kiao-form-stack`}>{options}</div> },
                        ...((script || aiTask) && (board?.id || handle) ? [{
                            key: 'tests', label: 'Tests', destroyOnHidden: true,
                            children: <FlowNodeTests key={flowNode.id} handle={(board?.id || handle)!} node={flowNode} />,
                        }] : []),
                        {
                            key: 'result', label: 'Result', destroyOnHidden: true,
                            children: (
                                <div className={`${styles.resultView} kiao-form-stack`}>
                                    {aiTask && <FlowNodeCosts handle={handle} flowNodeId={flowNode.id} />}
                                    {script && harnessAvailable && handle ? <>
                                        {hasScriptResult && result}
                                        <TaskTerminals boardId={board?.id ?? handle} nodeId={flowNode.id}
                                            fallback={hasScriptResult ? null : result} />
                                    </> : result}
                                </div>
                            ),
                        },
                    ] : []),
                    {
                        key: 'audit', label: 'Audit log', destroyOnHidden: true,
                        children: <FlowNodeAuditLog id={flowNode.id} revision={flowNode.revision} />,
                    },
                ]}
            />
            <ImagePasteModal {...imagePaste.modalProps} />
        </div>
    );
};
