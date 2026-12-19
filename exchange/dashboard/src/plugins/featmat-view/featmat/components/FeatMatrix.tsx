import React, { useState, useMemo, useCallback } from 'react';
import { Popover, Select } from 'antd';
import { IconButton } from '@kiao-dashboard-core';
import type { FeatMatrixProps, MoscowLevel } from '../lib/featmat-model';
import { supportLevel, supportComment } from '../lib/featmat-model';
import { SUPPORT_INFO, MOSCOW_INFO, MOSCOW_LEVELS, HELP_MARKDOWN } from '../lib/featmat-constants';
import { computeCellScore, cellBackground, computeOptionScore } from '../lib/featmat-scoring';
import { generateFeatMatrixSvg, downloadSvgString } from '../lib/featmat-svg-export';
import { DiagramMarkdown } from '@kiao-dashboard-kit/diagram-shared';
import './FeatMatrix.css';

const priorities = MOSCOW_LEVELS.map(value => ({ value, label: MOSCOW_INFO[value].label }));

export const FeatMatrix: React.FC<FeatMatrixProps> = ({ features, options, requirements, onExportSvg, onRequirementChange }) => {
    const firstReq = requirements?.[0] ?? null;
    const [showHelp, setShowHelp] = useState(false);

    const [selectedReqId, setSelectedReqId] = useState<string | null>(firstReq?.id ?? null);
    const [moscow, setMoscow] = useState<Record<string, MoscowLevel>>(() => {
        const init: Record<string, MoscowLevel> = {};
        for (const f of features) init[f.id] = firstReq?.weights[f.id] ?? 'could';
        return init;
    });

    const handleMoscowChange = (featureId: string, level: MoscowLevel) => {
        if (selectedReqId && onRequirementChange) {
            onRequirementChange(selectedReqId, featureId, level);
        } else {
            setSelectedReqId(null); // switch to Custom when the user edits manually
        }
        setMoscow(prev => ({ ...prev, [featureId]: level }));
    };

    const handleRequirementChange = (reqId: string | null) => {
        setSelectedReqId(reqId);
        const req = requirements?.find(r => r.id === reqId) ?? null;
        const newMoscow: Record<string, MoscowLevel> = {};
        for (const f of features) newMoscow[f.id] = req?.weights[f.id] ?? 'could';
        setMoscow(newMoscow);
    };

    const scoredOptions = useMemo(() => {
        return options
            .map(opt => ({ option: opt, score: computeOptionScore(opt, features, moscow) }))
            .sort((a, b) => b.score - a.score);
    }, [options, features, moscow]);

    const maxScore = useMemo(() => {
        if (scoredOptions.length === 0) return 1;
        return Math.max(1, scoredOptions[0].score);
    }, [scoredOptions]);

    const sortedFeatures = useMemo(() => {
        return [...features].sort((a, b) => {
            const wa = MOSCOW_INFO[moscow[a.id] ?? 'could'].weight;
            const wb = MOSCOW_INFO[moscow[b.id] ?? 'could'].weight;
            return wb - wa;
        });
    }, [features, moscow]);

    const handleExportSvg = useCallback(() => {
        const svg = generateFeatMatrixSvg(features, options, moscow);
        if (onExportSvg) {
            onExportSvg(svg);
        } else {
            downloadSvgString(svg);
        }
    }, [features, options, moscow, onExportSvg]);

    return (
        <div className="fm-container">
            <div className="fm-toolbar">
                {requirements && requirements.length > 0 && (
                    <div className="fm-req-selector">
                        <span className="fm-req-label">Requirements</span>
                        <Select<string>
                            aria-label="Requirements"
                            size="small"
                            value={selectedReqId ?? ''}
                            onChange={value => handleRequirementChange(value || null)}
                            options={[...requirements.map(req => ({ value: req.id, label: req.label })), { value: '', label: 'Custom' }]}
                        />
                        {selectedReqId && requirements.find(r => r.id === selectedReqId)?.description && (
                            <span className="fm-req-desc">
                                {requirements.find(r => r.id === selectedReqId)!.description}
                            </span>
                        )}
                    </div>
                )}
                <IconButton
                    type="plain"
                    label="How it works"
                    icon="?"
                    className="fm-help"
                    aria-expanded={showHelp}
                    onClick={() => setShowHelp(open => !open)}
                />
                <button className="fm-export-btn" onClick={handleExportSvg}>Export SVG</button>
            </div>
            {showHelp && (
                <DiagramMarkdown className="fm-help-content">{HELP_MARKDOWN}</DiagramMarkdown>
            )}
            <div className="fm-table-wrap">
            <table className="fm-table">
                <thead>
                    <tr>
                        <th className="fm-th-feature">Feature</th>
                        <th className="fm-th-moscow">Priority</th>
                        {scoredOptions.map(({ option, score }) => (
                            <th key={option.id} className="fm-th-option">
                                <div className="fm-option-header">
                                    <span className="fm-option-label">{option.label}</span>
                                    <span className="fm-option-score">{score}</span>
                                    <div className="fm-score-bar">
                                        <div
                                            className="fm-score-fill"
                                            style={{ width: `${(score / maxScore) * 100}%` }}
                                        />
                                    </div>
                                </div>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {sortedFeatures.map(feature => (
                        <tr key={feature.id} className={`fm-row fm-moscow-${moscow[feature.id] ?? 'could'}`}>
                            <td className="fm-td-feature">
                                <span className="fm-feature-label">{feature.label}</span>
                                {feature.description && (
                                    <span className="fm-feature-desc">{feature.description}</span>
                                )}
                            </td>
                            <td className="fm-td-moscow">
                                <Select<MoscowLevel>
                                    className="fm-moscow-select"
                                    aria-label={`${feature.label} priority`}
                                    size="small"
                                    value={moscow[feature.id] ?? 'could'}
                                    onChange={level => handleMoscowChange(feature.id, level)}
                                    options={priorities}
                                />
                            </td>
                            {scoredOptions.map(({ option }) => {
                                const entry = option.support[feature.id];
                                const level = supportLevel(entry);
                                const comment = supportComment(entry);
                                const info = level ? SUPPORT_INFO[level] : undefined;
                                const weight = MOSCOW_INFO[moscow[feature.id] ?? 'could'].weight;
                                const supScore = info ? info.score : 0;
                                const cs = computeCellScore(weight, supScore);
                                return (
                                    <td
                                        key={option.id}
                                        className={`fm-td-support ${level ? `fm-support-${level}` : 'fm-support-unknown'}${comment ? ' fm-has-comment' : ''}`}
                                        aria-label={info?.label}
                                        style={{ backgroundColor: cellBackground(cs) }}
                                    >
                                        {comment ? (
                                            <Popover
                                                trigger={['hover', 'click']}
                                                content={<DiagramMarkdown className="fm-comment-content">{comment}</DiagramMarkdown>}
                                            >
                                                <IconButton type="plain" className="fm-comment-trigger"
                                                    label={`Comment for ${feature.label}, ${option.label}`} icon={info?.emoji ?? '\u2014'} />
                                            </Popover>
                                        ) : info?.emoji ?? '\u2014'}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
            </div>
            <div className="fm-legend">
                {Object.entries(SUPPORT_INFO).map(([key, { label, emoji }]) => (
                    <span key={key} className="fm-legend-item">
                        {emoji} {label}
                    </span>
                ))}
            </div>
        </div>
    );
};
