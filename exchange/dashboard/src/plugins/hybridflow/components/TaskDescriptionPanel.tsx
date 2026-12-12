import React, { useEffect } from 'react';
import { FileMarkdownOutlined } from '@ant-design/icons';
import {
    CentralPanelControls, IconButton, markdownLinkDrop, saveOnKeyDown, useCentralStack, useToolBars,
} from '@kiao-dashboard-core';
import {
    MarkdownEditorBody, MarkdownEditorToolbar, TableOfContentsMenu, useLocalMarkdownEditorControls,
} from '@kiao-dashboard-kit/markdown-editor';
import { useFlowNodeEditing } from '../FlowNodeEditing-ctx';
import { useHybridflow } from '../Hybridflow-ctx';
import { isTask } from '../flowNodeType';

const PANEL_ID = 'task-description';

interface TaskDescriptionTarget {
    flowNodeId: string;
    boardId: string | undefined;
}

export const TaskDescriptionButton: React.FC<TaskDescriptionTarget> = ({ flowNodeId, boardId }) => {
    const { push } = useCentralStack();
    const { activeCentralTab } = useToolBars();

    return (
        <IconButton
            label="Open task description"
            tooltip={<><strong>Open task description</strong>: Read or edit it in Markdown.</>}
            icon={<FileMarkdownOutlined />}
            aria-haspopup="dialog"
            onClick={() => push({
                id: PANEL_ID,
                host: activeCentralTab() ?? undefined,
                title: 'Task description',
                content: <TaskDescriptionPanel flowNodeId={flowNodeId} boardId={boardId} />,
                documentation: [
                    { label: 'Edit and format a task description', page: 'hybridflow/editing-cards.md#editing' },
                    { label: 'Use the Markdown preview and editor', page: 'dcms/markdown.md' },
                ],
            })}
        />
    );
};

const TaskDescriptionPanel: React.FC<TaskDescriptionTarget> = ({ flowNodeId, boardId }) => {
    const { board, handle, selectedFlowNode, waitForBoardWrites } = useHybridflow();
    const { body, editBody, readOnly, title } = useFlowNodeEditing();
    const { close } = useCentralStack();
    const controls = useLocalMarkdownEditorControls({ defaultShowSource: false });
    const flowNode = selectedFlowNode?.flowNode;
    const matchesTask = board?.id === boardId && flowNode?.id === flowNodeId && isTask(flowNode.type);

    useEffect(() => {
        if (!matchesTask) close(PANEL_ID);
    }, [matchesTask, close]);

    if (!matchesTask) return null;

    return (
        <>
            <CentralPanelControls>
                <MarkdownEditorToolbar {...controls.toolbarProps} readOnly={readOnly} />
                <TableOfContentsMenu
                    value={body}
                    onNavigate={line => controls.editorRef.current?.goToLine(line)}
                />
            </CentralPanelControls>
            <MarkdownEditorBody
                {...controls.bodyProps}
                ref={controls.editorRef}
                value={body}
                onChange={readOnly ? undefined : editBody}
                onSourceKeyDown={event => saveOnKeyDown(event, () => { void waitForBoardWrites(); })}
                pdfTitle={title || 'Task description'}
                extensions={markdownLinkDrop}
                documentFolder=""
                imageFolder="tmp"
                imageDocumentName={handle || 'flowNode'}
                imageLinksFromRoot
                splitId="task-description-markdown"
            />
        </>
    );
};
