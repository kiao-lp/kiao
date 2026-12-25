import { useMemo, useState } from 'react';
import { Select } from 'antd';
import { IconButton, Tooltip } from '@kiao-dashboard-core';
import { DiagramMarkdown } from '@kiao-dashboard-kit/diagram-shared';
import type { CriteriaOptionsData, Criterion, RequirementLevel, RequirementLevels, Option } from '../lib/cropt-model';
import { assessmentLevel, assessmentComment } from '../lib/cropt-model';
import { ASSESSMENT_INFO, REQUIREMENT_INFO, REQUIREMENT_LEVELS } from '../lib/cropt-constants';
import { computeScoreGap, cellBackground, computeOptionScore } from '../lib/cropt-scoring';
import './CriteriaOptionsMatrix.css';

const requirementChoices = REQUIREMENT_LEVELS.map(value => ({ value, label: REQUIREMENT_INFO[value].label }));

function AssessmentCell({ criterion, option, requirement }: { criterion: Criterion; option: Option; requirement: RequirementLevel }) {
    const [pinned, setPinned] = useState(false);
    const entry = option.assessments[criterion.id];
    const level = assessmentLevel(entry);
    const comment = assessmentComment(entry);
    const info = level ? ASSESSMENT_INFO[level] : undefined;
    const label = info?.label ?? 'Not assessed';
    const score = computeScoreGap(REQUIREMENT_INFO[requirement].weight, info?.score ?? 0);

    return (
        <td
            className={`cropt-td-assessment${comment ? ' cropt-has-comment' : ''}`}
            style={{ backgroundColor: cellBackground(score) }}
            onKeyDown={event => {
                if (event.key === 'Escape') setPinned(false);
            }}
        >
            <Tooltip
                title={<>
                    <strong>{label}</strong>
                    {comment && <DiagramMarkdown className="cropt-comment-content">{comment}</DiagramMarkdown>}
                </>}
                placement="top"
                trigger={pinned ? 'click' : ['hover', 'focus']}
                open={pinned ? true : undefined}
                onOpenChange={open => {
                    if (!open) setPinned(false);
                }}
                interactive={!!comment}
                mouseLeaveDelay={0.3}
                destroyOnHidden
            >
                <IconButton
                    type="plain"
                    className="cropt-assessment-trigger"
                    label={`${label} for ${criterion.label}, ${option.label}`}
                    icon={<span aria-hidden="true">{info?.emoji ?? '—'}</span>}
                    onClick={() => setPinned(!pinned)}
                />
            </Tooltip>
        </td>
    );
}

interface CriteriaOptionsMatrixProps extends CriteriaOptionsData {
    levels: RequirementLevels;
    onRequirementChange: (criterionId: string, level: RequirementLevel) => void;
}

export function CriteriaOptionsMatrix({ criteria, options, requirements, levels, onRequirementChange }: CriteriaOptionsMatrixProps) {
    const scoredOptions = useMemo(() => options
        .map(option => ({ option, score: computeOptionScore(option, criteria, levels) }))
        .sort((a, b) => b.score - a.score), [options, criteria, levels]);
    const maxScore = Math.max(1, scoredOptions[0]?.score ?? 0);

    const sortedCriteria = useMemo(() => [...criteria].sort((a, b) =>
        REQUIREMENT_INFO[levels[b.id] ?? 'could'].weight - REQUIREMENT_INFO[levels[a.id] ?? 'could'].weight,
    ), [criteria, levels]);

    return (
        <div className="cropt-container">
            {requirements && (
                <div className="cropt-profile">
                    <strong>{requirements.label}</strong>
                    {requirements.description && <span>{requirements.description}</span>}
                </div>
            )}
            <div className="cropt-table-wrap">
                <table className="cropt-table">
                    <thead>
                        <tr>
                            <th scope="col" className="cropt-th-criterion">Criteria</th>
                            <th scope="col" className="cropt-th-requirement">Requirement</th>
                            {scoredOptions.map(({ option, score }) => (
                                <th key={option.id} scope="col" className="cropt-th-option">
                                    <div className="cropt-option-header">
                                        <span className="cropt-option-label">{option.label}</span>
                                        <span className="cropt-option-score">{score}</span>
                                        <div className="cropt-score-bar">
                                            <div
                                                className="cropt-score-fill"
                                                style={{ width: `${(score / maxScore) * 100}%` }}
                                            />
                                        </div>
                                    </div>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {sortedCriteria.map(criterion => {
                            const requirement = levels[criterion.id] ?? 'could';
                            return (
                                <tr key={criterion.id} className={`cropt-row cropt-requirement-${requirement}`}>
                                    <th scope="row" className="cropt-td-criterion">
                                        <span className="cropt-criterion-label">{criterion.label}</span>
                                        {criterion.description && (
                                            <span className="cropt-criterion-desc">{criterion.description}</span>
                                        )}
                                    </th>
                                    <td className="cropt-td-requirement">
                                        <Select<RequirementLevel>
                                            className="cropt-requirement-select"
                                            aria-label={`${criterion.label} requirement`}
                                            size="small"
                                            value={requirement}
                                            onChange={level => onRequirementChange(criterion.id, level)}
                                            options={requirementChoices}
                                        />
                                    </td>
                                    {scoredOptions.map(({ option }) => (
                                        <AssessmentCell key={option.id} criterion={criterion} option={option} requirement={requirement} />
                                    ))}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <div className="cropt-legend">
                {Object.entries(ASSESSMENT_INFO).map(([key, { label, emoji }]) => (
                    <span key={key} className="cropt-legend-item">
                        <span aria-hidden="true">{emoji}</span> {label}
                    </span>
                ))}
            </div>
        </div>
    );
}
