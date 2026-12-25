import React, { useState } from 'react';
import { Button } from 'antd';
import { AgentCreationModal } from '../agentic-resources/components/AgentCreationModal';
import { useHarnessOptions } from '../useHarnessOptions';
import { useAgents } from '../Agents-ctx';
import { useRunners } from '../Runners-ctx';
import { effortProblem, hasLegacyHarness, SettingsChanges, effortsForSelection, FlowNodeSettings } from '../flowNodeSettings';
import { hasFolder, isForAgent, settingsHarness, FlowNodeType } from '../flowNodeType';
import {
    AgentSelect, EffortSelect, TaskFolderInput, PermissionSelect, RunnerSelect, ScheduleInput,
} from './FlowNodeControls';
import { ContainerProfileSelect } from './ContainerProfileSelect';
import styles from '../Hybridflow.module.css';

interface FlowNodeMetaEditorProps {
    type: FlowNodeType;
    settings: FlowNodeSettings;
    at: string;
    duration?: string;
    readOnly?: boolean;
    showFolder?: boolean;
    showRunner?: boolean;
    containerProfile?: string;
    onContainerProfileChange?: (profile: string) => void;
    onChange: (changes: SettingsChanges) => void;
    onSchedule: (next: string, duration?: string) => void;
}

type AISettingsProps = Pick<FlowNodeMetaEditorProps,
    'settings' | 'onChange' | 'readOnly' | 'containerProfile' | 'onContainerProfileChange'
> & { optional?: boolean };

export const AISettingsEditor: React.FC<AISettingsProps> = ({
    settings, onChange, readOnly, optional, containerProfile, onContainerProfileChange,
}) => {
    const { agents: managed, loading, error } = useAgents();
    const [installing, setInstalling] = useState(false);
    const { harnesses, optionsFor } = useHarnessOptions();
    const own = optionsFor(settingsHarness(settings, managed) || harnesses[0]?.value || '');
    const agent = managed.find(one => one.id === settings.agent);
    const efforts = effortsForSelection(own, settings.profileId, settings.model);
    const effortError = effortProblem(own.value, efforts, settings.effort);
    const effortErrorId = React.useId();
    const chooser = <AgentSelect settings={settings} agents={managed} agentsLoading={loading} error={error}
        onChange={onChange} disabled={readOnly} allowClear={optional} />;

    return (
        <>
            <div className={`${styles.metaRow} kiao-form-row`}>
                {optional ? <div className={styles.boardAgent}>{chooser}</div> : chooser}
                <EffortSelect settings={settings} options={efforts} onChange={onChange} disabled={readOnly} allowClear={optional}
                    errorId={effortError ? effortErrorId : undefined} />
                <PermissionSelect settings={settings} options={own.permissionModes} onChange={onChange} disabled={readOnly} allowClear={optional} />
            </div>
            {effortError && <div role="alert" id={effortErrorId}>{effortError}</div>}
            {onContainerProfileChange && (own.value || containerProfile) &&
                <div className={`${styles.metaRow} kiao-form-row`}>
                    <ContainerProfileSelect harnesses={[own.value]} disabled={readOnly} value={containerProfile} onChange={onContainerProfileChange} />
                </div>}
            {settings.agent && !agent && !hasLegacyHarness(settings) && !loading && !error && <div role="alert">
                Missing agent · {settings.agent}. Choose another agent or <Button type="link" disabled={readOnly} onClick={() => setInstalling(true)}>Reinstall agent…</Button>
            </div>}
            <AgentCreationModal open={installing} reinstall onClose={() => setInstalling(false)} />
        </>
    );
};

/** Type-specific settings. */
export const FlowNodeMetaEditor: React.FC<FlowNodeMetaEditorProps> = ({
    type, settings, at, duration, onChange, onSchedule, readOnly, showFolder = true, showRunner = true,
    containerProfile, onContainerProfileChange,
}) => {
    const { runners } = useRunners();

    return (
        <div className={styles.meta} data-testid="flow-node-meta">
            {type === 'scheduler' && (
                <div className={styles.metaRow}>
                    <ScheduleInput at={at} duration={duration} onChange={onSchedule} />
                </div>
            )}
            {isForAgent(type) && (
                <AISettingsEditor settings={settings} onChange={onChange} readOnly={readOnly}
                    containerProfile={containerProfile} onContainerProfileChange={onContainerProfileChange} />
            )}
            {showFolder && hasFolder(type)
                && <TaskFolderInput settings={settings} required={isForAgent(type)} onChange={onChange} disabled={readOnly} />}
            {showRunner && isForAgent(type) && (
                <div className={styles.metaRow}>
                    <RunnerSelect settings={settings} runners={runners} onChange={onChange} />
                </div>
            )}
        </div>
    );
};
