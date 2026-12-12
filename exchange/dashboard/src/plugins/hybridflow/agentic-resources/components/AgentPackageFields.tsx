import React, { useEffect, useState } from 'react';
import { AutoComplete, Input, Select } from 'antd';
import { CommitInput, FormField, FormFields, Tooltip } from '@kiao-dashboard-core';
import { HARNESS_HELP, useAgentHarnessOptions } from '../useAgentHarnessOptions';
import type { AgentDto, AgentPatchDto, AgentVersionDto } from '../types';
import type { useDraftWriter } from '../../useDraftWriter';
import styles from './PackageEditor.module.css';

export const INSTRUCTIONS_HELP = 'Standing instructions included with every turn.';

interface DraftProps {
    agent: AgentDto;
    writer: ReturnType<typeof useDraftWriter<AgentPatchDto>>;
    disabled: boolean;
    children?: React.ReactNode;
}

/** Keep the typed spelling until this edit is committed, including while an earlier save reloads the agent. */
function useAgentText(agent: AgentDto, key: keyof AgentPatchDto, writer: DraftProps['writer']) {
    const stored = agent[key] ?? '';
    const [draft, setDraft] = useState<{ text: string }>();
    const { hasPending } = writer;
    useEffect(() => {
        if (!hasPending(key)) {
            setDraft(current => current?.text.trim() === stored ? current : undefined);
        }
    }, [stored, key, hasPending]);

    const change = (text: string) => {
        setDraft({ text });
        const value = text.trim();
        if (key === 'name' && !value) writer.discard(key);
        else if (key === 'effort' || key === 'profileId') void writer.commit({ [key]: value });
        else writer.schedule({ [key]: value });
    };
    const commit = () => {
        if (!draft) return;
        const release = () => setDraft(current => current === draft ? undefined : current);
        const value = draft.text.trim();
        if (key === 'name' && !value) release();
        else if (writer.hasPending(key)) void writer.flush().then(release);
        else if (value !== stored) void writer.commit({ [key]: value }).then(release);
        else release();
    };
    return { value: draft?.text ?? stored, change, commit };
}

export const AgentPackageFields: React.FC<DraftProps> = ({ agent, writer, disabled: draftDisabled, children }) => {
    const { harnesses, modelsFor, profilesFor, needsProfile, harnessLabelOf } = useAgentHarnessOptions();
    const name = useAgentText(agent, 'name', writer);
    const model = useAgentText(agent, 'model', writer);
    const description = useAgentText(agent, 'description', writer);
    const instructions = useAgentText(agent, 'instructions', writer);
    const effortField = useAgentText(agent, 'effort', writer);
    const profile = useAgentText(agent, 'profileId', writer);

    const effort = <FormField className={styles.grow} label="Default effort">
        <Input value={effortField.value} aria-label="Agent effort"
            onChange={event => effortField.change(event.target.value)} onBlur={effortField.commit} />
    </FormField>;

    return <FormFields className={styles.settings} disabled={draftDisabled}>
        <FormField label="Name">
            <CommitInput
                size="middle"
                value={name.value}
                aria-label="Agent name"
                data-testid="agent-name"
                onDraftChange={name.change}
                onCommit={name.commit}
            />
        </FormField>
        <FormField label="Description">
            <Input.TextArea
                value={description.value}
                placeholder="When to choose this agent…"
                autoSize={{ minRows: 2, maxRows: 8 }}
                onChange={event => description.change(event.target.value)}
                onBlur={description.commit}
                aria-label="Agent description"
                data-testid="agent-description"
            />
        </FormField>
        <FormField label={<Tooltip title={INSTRUCTIONS_HELP}><span>Standing instructions</span></Tooltip>}>
            <Input.TextArea
                value={instructions.value}
                placeholder="Standing instructions…"
                autoSize={{ minRows: 4, maxRows: 12 }}
                onChange={event => instructions.change(event.target.value)}
                onBlur={instructions.commit}
                aria-label="Standing instructions"
                data-testid="agent-instructions"
            />
        </FormField>
        {children}
        {agent.harnesses?.length ? <div className={styles.row}>
            <FormField className={styles.grow} label="Supported harnesses">
                <span>{agent.harnesses.map(harnessLabelOf).join(', ')}</span>
            </FormField>
            {effort}
        </div> : <>
            {needsProfile(agent.harness) && <FormField label="Execution profile">
                <AutoComplete aria-label="Agent profile" disabled={draftDisabled} value={profile.value}
                    placeholder="Profile id or configured Pi default"
                    options={profilesFor(agent.harness).map(one => ({ value: one.id, label: `${one.name} · ${one.id}` }))}
                    onChange={profile.change} onBlur={profile.commit} />
                <span>{profilesFor(agent.harness).find(one => one.id === agent.profileId)?.message
                    ?? (agent.profileId && !profilesFor(agent.harness).some(one => one.id === agent.profileId) ? 'Profile unavailable on this runner; reference preserved.' : '')}</span>
            </FormField>}
            <div className={styles.row}>
                <FormField className={styles.grow} label={<Tooltip title={HARNESS_HELP}><span>Harness</span></Tooltip>}>
                    <Select
                        disabled={draftDisabled || harnesses.length === 0}
                        value={agent.harness}
                        options={harnesses}
                        onChange={harness => void writer.commit({ harness })}
                        aria-label="Harness"
                        data-testid="agent-harness"
                        popupMatchSelectWidth={false}
                    />
                </FormField>
                <FormField className={styles.grow} label="Model">
                    <AutoComplete
                        disabled={draftDisabled}
                        value={model.value}
                        options={modelsFor(agent.harness, agent.profileId)}
                        placeholder="Default model"
                        onChange={model.change}
                        onBlur={model.commit}
                        aria-label="Model"
                        data-testid="agent-model"
                    />
                </FormField>
                {effort}
            </div>
        </>}
    </FormFields>;
};

export const AgentPublication: React.FC<{ publication: AgentVersionDto }> = ({ publication }) => {
    const { harnessLabelOf } = useAgentHarnessOptions();
    const settings = [...(publication.harnesses ?? [publication.harness]).map(harnessLabelOf),
        publication.model, publication.profileId, publication.effort].filter(Boolean);
    return <div className={styles.publication} data-testid="agent-publication">
        <strong>{publication.name}</strong>
        <span>{settings.join(' · ')}</span>
        <span>Published {new Date(publication.publishedAt).toLocaleString()}</span>
        {publication.repository && <span className={styles.meta}>{publication.repository}</span>}
        {publication.commit && <code className={styles.id}>{publication.commit}</code>}
        {publication.description && <p className={styles.prose}>{publication.description}</p>}
        {publication.instructions && <pre className={styles.prose}>{publication.instructions}</pre>}
    </div>;
};
