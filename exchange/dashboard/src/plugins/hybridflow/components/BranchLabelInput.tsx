import React from 'react';
import { CommitInput, Tooltip } from '@kiao-dashboard-core';
import type { FlowNode } from '../boardContent';
import { MAX_BRANCH_LABEL } from '@kiao-dashboard-kit/board-drawing';

interface Props {
    node: FlowNode;
    target: string;
    name: string;
    fallback?: string;
    readOnly: boolean;
    onChange: (labels: Record<string, string>) => void;
}

export const BranchLabelInput: React.FC<Props> = ({ node, target, name, fallback, readOnly, onChange }) => {
    const value = node.branchLabels?.[target] ?? '';
    const commit = (text: string) => {
        const label = text.trim();
        if (label === value) return;
        const labels = { ...node.branchLabels };
        if (label) labels[target] = label;
        else delete labels[target];
        onChange(labels);
    };
    const help = <>
        <strong>Branch label</strong> (up to {MAX_BRANCH_LABEL} characters)
        {fallback && <> Clear to restore <strong>{fallback}</strong>.</>}
    </>;
    return (
        <Tooltip title={help} trigger={['hover', 'focus']}>
            <CommitInput
                aria-label={`Branch label for ${name}`}
                placeholder={fallback ? `Label (${fallback})` : 'Branch label'}
                value={value}
                readOnly={readOnly}
                maxLength={MAX_BRANCH_LABEL}
                onCommit={commit}
                blurOnEnter
            />
        </Tooltip>
    );
};
