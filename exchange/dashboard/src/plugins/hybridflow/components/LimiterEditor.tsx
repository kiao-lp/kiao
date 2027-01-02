import React, { useEffect, useId, useState } from 'react';
import { Button, Select } from 'antd';
import { CommitInput, Tooltip } from '@kiao-dashboard-core';
import { flowNodeConfigurationIssues, type BoardContent, type FlowNode } from '../boardContent';
import type { FlowNodeEdit } from '../boardOps';
import { canConnect } from '../flowConnections';
import { isPassCount, LIMITER_BRANCHES, MAX_PASSES, readLimiter } from '../flowNodeLimiter';
import { LIMITER_LABELS } from '@kiao-dashboard-kit/board-drawing';
import { BranchLabelInput } from './BranchLabelInput';
import { RequiredMark } from './FlowNodeControls';
import styles from '../Hybridflow.module.css';

interface Props {
    node: FlowNode;
    content: BoardContent;
    readOnly: boolean;
    onChange: (edit: FlowNodeEdit) => void;
}

export const LimiterEditor: React.FC<Props> = ({ node, content, readOnly, onChange }) => {
    const id = useId();
    const { maxPasses, remainingPasses } = readLimiter(node);
    const [draft, setDraft] = useState(String(maxPasses));
    useEffect(() => setDraft(String(maxPasses)), [maxPasses]);
    const maximum = Number(draft);
    const invalid = draft === '' || !isPassCount(maximum);

    const branches = node.onSuccess.flowNodes;
    const issues = flowNodeConfigurationIssues(node, content);
    const limiterIssue = issues.find(issue => issue.label === 'Limiter');
    const options = content.flowNodes
        .filter(target => !target.archived && canConnect(content.flowNodes, node.id, target.id))
        .map(target => ({ value: target.id, label: target.title || 'Untitled', title: '' }));

    const setBranch = (index: number, target: string | undefined) => {
        const next = [...branches];
        const other = 1 - index;
        if (target === undefined) {
            next.splice(index, 1);
        } else {
            if (target === next[other]) next[other] = next[index];
            next[index] = target;
        }
        onChange({ onSuccess: { ...node.onSuccess, flowNodes: next } });
    };

    return (
        <div className={styles.meta}>
            <label htmlFor={id}>Maximum passes</label>
            <div className={`${styles.limiterCount} kiao-form-row`}>
                <CommitInput
                    id={id}
                    type="number"
                    min={0}
                    max={MAX_PASSES}
                    step={1}
                    value={draft}
                    disabled={readOnly}
                    status={invalid ? 'error' : undefined}
                    aria-invalid={invalid}
                    onDraftChange={setDraft}
                    onCommit={() => {
                        if (invalid) return;
                        setDraft(String(maximum));
                        if (maximum !== maxPasses) onChange({ maxPasses: maximum });
                    }}
                    blurOnEnter
                />
                <Button
                    size="small"
                    disabled={readOnly || remainingPasses === maxPasses}
                    onClick={() => onChange({ resetPasses: true })}
                >
                    Reset counter
                </Button>
            </div>
            {invalid && <span role="alert">Enter a whole number from 0 to {MAX_PASSES}.</span>}
            {LIMITER_BRANCHES.map((label, index) => {
                const branchId = `${id}-${index}`;
                const issue = issues.find(issue => issue.label === label);
                return (
                    <React.Fragment key={label}>
                        <label htmlFor={branchId}>{label}</label>
                        <div className={`${styles.branchLabelRow} kiao-form-row`}>
                            <Tooltip title={<><strong>{label}</strong>{index === 0 && <RequiredMark />}</>} trigger={['hover', 'focus']}>
                                <Select<string>
                                    id={branchId}
                                    aria-label={label}
                                    aria-required={index === 0 || undefined}
                                    aria-invalid={!!issue}
                                    aria-describedby={issue ? `${branchId}-error` : undefined}
                                    size="small"
                                    status={issue ? 'error' : undefined}
                                    value={branches[index]}
                                    labelRender={({ label }) => <span>{label ?? 'Unavailable successor'}</span>}
                                    options={options.filter(option => branches[index] || option.value !== branches[1 - index])}
                                    placeholder={index === 0 ? 'Choose successor' : 'End chain here'}
                                    disabled={readOnly || (index === 1 && !branches[0])}
                                    allowClear
                                    onChange={target => setBranch(index, target)}
                                />
                            </Tooltip>
                            {branches[index] && <BranchLabelInput
                                key={branches[index]} node={node} target={branches[index]} name={label}
                                fallback={LIMITER_LABELS[index]} readOnly={readOnly}
                                onChange={branchLabels => onChange({ branchLabels })}
                            />}
                        </div>
                        {issue && <span id={`${branchId}-error`} role="alert">{label} {issue.description}</span>}
                    </React.Fragment>
                );
            })}
            {limiterIssue && <span role="alert">{limiterIssue.label} {limiterIssue.description}</span>}
        </div>
    );
};
