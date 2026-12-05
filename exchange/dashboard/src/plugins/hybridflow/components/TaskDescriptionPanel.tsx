import React, { useEffect } from 'react';
import { FileMarkdownOutlined } from '@ant-design/icons';
import {
    CentralPanelControls, IconButton, markdownLinkDrop, useCentralStack, useToolBars,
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
            tooltip="Open task description in the Markdown editor"
            icon={<FileMarkdownOutlined />}
            aria-haspopup="dialog"
            onClick={() => push({
                id: PANEL_ID,
                host: activeCentralTab() ?? undefined,
                title: 'Task description',
                content: <TaskDescriptionPanel flowNodeId={flowNodeId} boardId={boardId} />,
            })}
        />
    );
};

const TaskDescriptionPanel: React.FC<TaskDescriptionTarget> = ({ flowNodeId, boardId }) => {
    const { board, handle, selectedFlowNode } = useHybridflow();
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
