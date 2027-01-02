import React from 'react';
import { FlowNodeSettings } from '../flowNodeSettings';
import { FlowNodeSuccess } from '../flowNodeSuccess';
import { hasRoutes, hasTransition, FlowNodeType, splits } from '../flowNodeType';
import { BoardContent } from '../boardContent';
import { CompactCheck, NextFlowNodeSelect, TransitionModeSelect } from './FlowNodeControls';
import styles from '../Hybridflow.module.css';

interface FlowNodeSuccessEditorProps {
    success: FlowNodeSuccess;
    content: BoardContent;
    flowNodeId: string;
    type: FlowNodeType;

    settings: FlowNodeSettings;
    onChange: (next: FlowNodeSuccess) => void;
    readOnly?: boolean;
}

/** AI nodes can compact and hand on their conversation independently of naming a successor. */
export const FlowNodeSuccessEditor: React.FC<FlowNodeSuccessEditorProps> = ({
    success, content, flowNodeId, type, settings, onChange, readOnly,
}) => {
    // System scripts store their single link in the same list that their exit-code routes reference.
    const systemScript = type === 'system-script';
    const selection = systemScript ? { ...success, flowNode: success.flowNodes[0] ?? '', flowNodes: [] } : success;
    const changeSelection = (next: FlowNodeSuccess) => onChange(systemScript
        ? { ...success, flowNodes: next.flowNode ? [next.flowNode] : [] }
        : next);

    return (
        <div className={styles.meta} data-testid="flow-node-success">
            <div className={`${styles.metaRow} kiao-form-row`}>
                {hasTransition(type)
                    && <CompactCheck success={success} settings={settings} onChange={onChange} disabled={readOnly} />}
                {hasTransition(type)
                    && <TransitionModeSelect success={success} settings={settings} onChange={onChange} disabled={readOnly} />}
                <NextFlowNodeSelect
                    success={selection} content={content} flowNodeId={flowNodeId}
                    multiple={splits(type)} exclusive={hasRoutes(type)} onChange={changeSelection}
                    disabled={readOnly}
                />
            </div>
        </div>
    );
};
