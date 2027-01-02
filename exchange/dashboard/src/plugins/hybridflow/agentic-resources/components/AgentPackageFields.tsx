import React, { useEffect, useId, useState } from 'react';
import { Input, theme } from 'antd';
import { CommitInput, FormField, FormFields } from '@kiao-dashboard-core';
import type { AgentDto, AgentPatchDto, AgentVersionDto } from '../types';
import type { useDraftWriter } from '../../useDraftWriter';
import { harnessLabelOf, SupportedHarnessesField } from './SupportedHarnessesField';
import styles from './PackageEditor.module.css';

interface DraftProps {
    agent: AgentDto;
    writer: ReturnType<typeof useDraftWriter<AgentPatchDto>>;
    disabled: boolean;
    children?: React.ReactNode;
}

/** Keep the typed spelling until this edit is committed, including while an earlier save reloads the agent. */
function useAgentText(agent: AgentDto, key: 'name' | 'description' | 'instructions', writer: DraftProps['writer']) {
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
    const { token } = theme.useToken();
    const formId = useId();
    const name = useAgentText(agent, 'name', writer);
    const description = useAgentText(agent, 'description', writer);
    const instructions = useAgentText(agent, 'instructions', writer);
    const [draftHarnesses, setDraftHarnesses] = useState<string[]>();

    const selectHarnesses = (harnesses: string[]) => {
        setDraftHarnesses(harnesses);
        void writer.commit({ harnesses }).then(() => setDraftHarnesses(current => current === harnesses ? undefined : current));
    };

    return <FormFields disabled={draftDisabled}>
        <div className={styles.overviewFields}>
            <FormField htmlFor={`${formId}-name`} label={<>Agent name&nbsp;<span aria-hidden style={{ color: token.colorError }}>*</span></>}>
                <CommitInput
                    id={`${formId}-name`}
                    size="middle"
                    value={name.value}
                    required
                    data-testid="agent-name"
                    onDraftChange={name.change}
                    onCommit={name.commit}
                />
            </FormField>
            <SupportedHarnessesField value={draftHarnesses ?? agent.harnesses} onChange={selectHarnesses} disabled={draftDisabled} />
        </div>
        <FormField htmlFor={`${formId}-description`} label="Description">
            <Input.TextArea
                id={`${formId}-description`}
                value={description.value}
                placeholder="When to choose this agent…"
                autoSize={{ minRows: 2, maxRows: 8 }}
                onChange={event => description.change(event.target.value)}
                onBlur={description.commit}
                data-testid="agent-description"
            />
        </FormField>
        <FormField htmlFor={`${formId}-instructions`} label="Standing instructions"
            help={<span id={`${formId}-instructions-help`}>Included with every turn.</span>}>
            <Input.TextArea
                id={`${formId}-instructions`}
                aria-describedby={`${formId}-instructions-help`}
                value={instructions.value}
                autoSize={{ minRows: 4, maxRows: 12 }}
                onChange={event => instructions.change(event.target.value)}
                onBlur={instructions.commit}
                data-testid="agent-instructions"
            />
        </FormField>
        {children}
    </FormFields>;
};

export const AgentPublication: React.FC<{ publication: AgentVersionDto }> = ({ publication }) => {
    return <div className={styles.publication} data-testid="agent-publication">
        <div className={styles.field}>
            <strong>{publication.name}</strong>
            <span>Published {new Date(publication.publishedAt).toLocaleString()}</span>
            {publication.repository && <span className={styles.meta}>{publication.repository}</span>}
            {publication.commit && <code className={styles.id}>{publication.commit}</code>}
        </div>
        <FormField label="Supported harnesses">
            <span>{publication.harnesses.map(harnessLabelOf).join(' · ')}</span>
        </FormField>
        {publication.description && <FormField label="Description">
            <p className={styles.prose}>{publication.description}</p>
        </FormField>}
        {publication.instructions && <FormField label="Standing instructions">
            <pre className={styles.prose}>{publication.instructions}</pre>
        </FormField>}
    </div>;
};
