import React, { useRef, useState } from 'react';
import { Alert, AutoComplete, Button, ConfigProvider, Input, Modal, Select } from 'antd';
import { useAgents } from '../Agents-ctx';
import type { AgentDto, NewAgentDto } from '../types';
import { useAgentHarnessOptions } from '../useAgentHarnessOptions';
import styles from './PackageEditor.module.css';

/** New-agent form panel. */
const AgentCreatorPanel: React.FC<{
    reinstall?: boolean;
    saving: boolean;
    onClose: () => void;
    onSubmit: (draft: NewAgentDto) => Promise<void>;
}> = ({ reinstall, saving, onClose, onSubmit }) => {
    const { harnesses, modelsFor, profilesFor, needsProfile } = useAgentHarnessOptions();
    const [name, setName] = useState('');
    const [selectedHarness, setHarness] = useState('');
    const [model, setModel] = useState('');
    const [effort, setEffort] = useState('');
    const [profileId,setProfileId]=useState('');
    const [description, setDescription] = useState('');
    const [instructions, setInstructions] = useState('');
    const [repository, setRepository] = useState('');
    const [error, setError] = useState('');

    const requestedHarness = selectedHarness || harnesses[0]?.value;
    const harness = harnesses.find(option => option.value === requestedHarness)?.value ?? '';
    const gitRepository = repository.trim();
    const draft: NewAgentDto = {
        repository: gitRepository || undefined, importOnly: reinstall || undefined,
        name: name.trim(), harness, effort, profileId: (harness && profileId) || undefined, model: (harness && model.trim()) || undefined,
        description: description.trim() || undefined, instructions: instructions.trim() || undefined,
    };
    const canSubmit = !saving && (gitRepository !== '' || (!reinstall && Boolean(draft.name && harness)));

    const createAgent = () => {
        if (!canSubmit) return;
        setError('');
        void onSubmit(draft).catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
    };

    return (
        <div className={styles.editor} data-testid="agent-creator">
            {error && <Alert type="error" title={error} />}
            <div className={styles.field}>
                <span className={styles.label}>Git repository URL or path</span>
                <Input autoFocus value={repository} aria-label="Git repository URL or path" placeholder="https://github.com/owner/agent.git"
                    onChange={event => setRepository(event.target.value)} onPressEnter={createAgent} />
                {!reinstall && <span>{gitRepository
                    ? 'Draft settings apply when initializing the repository. The initial commit is pushed to Git.'
                    : 'Leave empty to create a local Git repository.'}</span>}
            </div>
            {!reinstall && <>
            <div className={styles.field}>
                <span className={styles.label}>Name</span>
                <Input
                    value={name}
                    placeholder={gitRepository ? 'Repository name by default' : 'Agent name'}
                    aria-label="New agent name"
                    data-testid="new-agent-name"
                    onChange={event => setName(event.target.value)}
                    onPressEnter={createAgent}
                />
            </div>
            {needsProfile(harness) && <div className={styles.field}>
                <span className={styles.label}>Execution profile</span>
                <AutoComplete aria-label="New agent profile" value={profileId} placeholder="Profile id or configured Pi default"
                    options={profilesFor(harness).map(one => ({value:one.id,label:`${one.name} · ${one.id}`}))}
                    onChange={value => { setHarness(harness); setProfileId(value); }} />
                <span>{profilesFor(harness).find(one => one.id === profileId)?.message}</span>
            </div>}
            <div className={styles.row}>
                <div className={`${styles.field} ${styles.grow}`}>
                    <span className={styles.label}>Harness</span>
                    <Select
                        value={harness || undefined}
                        placeholder="Harness"
                        options={harnesses}
                        onChange={value => { setHarness(value); setProfileId(''); setModel(''); }}
                        aria-label="New agent harness"
                        data-testid="new-agent-harness"
                        popupMatchSelectWidth={false}
                    />
                </div>
                <div className={`${styles.field} ${styles.grow}`}>
                    <span className={styles.label}>Model</span>
                    <AutoComplete
                        value={harness ? model : ''}
                        disabled={!harness}
                        options={modelsFor(harness,profileId)}
                        placeholder="Default model"
                        onChange={value => { setHarness(harness); setModel(value); }}
                        aria-label="New agent model"
                        data-testid="new-agent-model"
                    />
                </div>
                <div className={`${styles.field} ${styles.grow}`}>
                    <span className={styles.label}>Default effort</span>
                    <Input value={effort} aria-label="New agent effort"
                        onChange={event => setEffort(event.target.value)} />
                </div>
            </div>
            <div className={styles.field}>
                <span className={styles.label}>Description</span>
                <Input.TextArea
                    value={description}
                    placeholder="When to choose this agent…"
                    autoSize={{ minRows: 3, maxRows: 12 }}
                    onChange={event => setDescription(event.target.value)}
                    aria-label="New agent description"
                    data-testid="new-agent-description"
                />
            </div>
            <div className={styles.field}>
                <span className={styles.label}>Standing instructions</span>
                <Input.TextArea
                    value={instructions}
                    placeholder="Standing instructions…"
                    autoSize={{ minRows: 4, maxRows: 16 }}
                    onChange={event => setInstructions(event.target.value)}
                    aria-label="New agent instructions"
                    data-testid="new-agent-instructions"
                />
            </div>
            </>}
            <div className={styles.actions}>
                <Button onClick={onClose}>Cancel</Button>
                <Button type="primary" onClick={createAgent}
                    disabled={!canSubmit} loading={saving} aria-busy={saving}
                    data-testid="create-agent">
                    {reinstall ? 'Reinstall' : 'Create'}
                </Button>
            </div>
        </div>
    );
};

export const AgentCreationModal: React.FC<{ open: boolean; reinstall?: boolean; onClose: () => void; onCreated?: (agent: AgentDto) => void }> = ({ open, reinstall, onClose, onCreated }) => {
    const { create } = useAgents();
    const { componentDisabled } = ConfigProvider.useConfig();
    const [saving, setSaving] = useState(false);
    const submitting = useRef(false);

    const submit = async (draft: NewAgentDto) => {
        if (submitting.current) return;
        submitting.current = true;
        setSaving(true);
        try {
            const agent = await create(draft);
            onClose();
            onCreated?.(agent);
        } finally {
            submitting.current = false;
            setSaving(false);
        }
    };

    const dismiss = () => { if (!submitting.current) onClose(); };

    return (
        <Modal title={reinstall ? 'Reinstall agent' : 'New agent'} width={reinstall ? undefined : 720}
            open={open} onCancel={dismiss} closable={!saving} footer={null} destroyOnHidden>
            <ConfigProvider componentDisabled={saving || componentDisabled}>
                <AgentCreatorPanel reinstall={reinstall} saving={saving} onClose={dismiss} onSubmit={submit} />
            </ConfigProvider>
        </Modal>
    );
};
