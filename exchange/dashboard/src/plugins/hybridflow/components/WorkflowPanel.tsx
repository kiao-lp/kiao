import React, { useEffect, useRef } from 'react';
import { Input, type InputRef } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import { IconButton, useConfirmation } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { workflowDeletion } from './workflowDeletion';
import styles from '../Hybridflow.module.css';
import { GroupFields } from './GroupFields';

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
        return <div className={styles.panelHint}>Select a workflow on the board to edit it.</div>;
    }

    return (
        <div className={styles.panel} data-testid="workflow-panel">
            <div className={styles.panelHeader}>
                <span className={styles.panelKind}>Workflow</span>
                <IconButton
                    label="Delete workflow"
                    danger
                    icon={<DeleteOutlined />}
                    data-testid="delete-workflow"
                    onClick={() => confirm({
                        ...workflowDeletion(workflow, content?.flowNodes ?? [], board),
                        onConfirm: () => removeWorkflows([workflow.id]),
                    })}
                />
            </div>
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
            <GroupFields key={`${board?.id}/${workflow.id}`} label="Workflow" group={workflow} folder={workflow.workflowFolder}
                save={edit => editGroup(workflow.id, edit)} />
        </div>
    );
};
