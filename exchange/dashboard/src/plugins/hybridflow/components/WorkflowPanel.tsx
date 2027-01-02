import React, { useEffect, useRef } from 'react';
import { Input, type InputRef } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { CentralPanelControls, IconButton, Tooltip, useConfirmation } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { workflowDeletion } from './workflowDeletion';
import styles from '../Hybridflow.module.css';
import { ContextGroupPanel } from './ContextGroupPanel';

export const WorkflowPanel: React.FC = () => {
    const confirm = useConfirmation();
    const {
        board, content, selectedWorkflowGroup: workflow, editGroup, editWorkflow, removeWorkflows,
        titleCaret, takeTitleCaret,
    } = useHybridflow();
    const nameRef = useRef<InputRef>(null);

    useEffect(() => {
        if (!workflow || titleCaret !== workflow.id) return;
        takeTitleCaret();
        nameRef.current?.focus();
    }, [workflow, titleCaret, takeTitleCaret]);

    if (!workflow) {
        return <>
            <CentralPanelControls caption="Workflow" />
            <div className={styles.panelHint}>Select a workflow on the board to edit it.</div>
        </>;
    }

    const nameField = (
        <Tooltip title={<strong>Workflow name</strong>} trigger={['hover', 'focus']}>
            <Input
                ref={nameRef}
                size="small"
                className={styles.panelTitle}
                value={workflow.name}
                placeholder="Workflow name"
                aria-label="Workflow name"
                data-testid="workflow-name"
                onChange={event => editWorkflow(workflow.id, event.target.value)}
            />
        </Tooltip>
    );
    return (
        <>
            <CentralPanelControls caption="Workflow">
                <div className={styles.contextGroupControls}>
                    <IconButton
                        label="Delete workflow"
                        tooltip
                        danger
                        icon={<DeleteOutlined />}
                        data-testid="delete-workflow"
                        onClick={() => confirm({
                            ...workflowDeletion(workflow, content?.flowNodes ?? [], board),
                            onConfirm: () => removeWorkflows([workflow.id]),
                        })}
                    />
                </div>
            </CentralPanelControls>
            <ContextGroupPanel key={`${board?.id}/${workflow.id}`} label="Workflow" group={workflow} nameField={nameField}
                folder={workflow.workflowFolder} save={edit => editGroup(workflow.id, edit)} testId="workflow-panel" />
        </>
    );
};
