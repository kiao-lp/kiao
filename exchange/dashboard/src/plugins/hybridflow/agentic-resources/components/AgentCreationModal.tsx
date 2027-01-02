import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, ConfigProvider, Input, Modal, theme } from 'antd';
import { InProgressFeedback, Tooltip } from '@kiao-dashboard-core';
import { useAgents } from '../Agents-ctx';
import { useResourceClient } from '../Client-ctx';
import type { AgentDto, NewAgentDto } from '../types';
import styles from './PackageEditor.module.css';

const AgentCreatorPanel: React.FC<{
    reinstall?: boolean;
    saving: boolean;
    onClose: () => void;
    onSubmit: (draft: NewAgentDto) => Promise<void>;
}> = ({ reinstall, saving, onClose, onSubmit }) => {
    const client = useResourceClient();
    const { token } = theme.useToken();
    const { componentDisabled } = ConfigProvider.useConfig();
    const formId = useId();
    const feedbackId = `${formId}-repository-feedback`;
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [instructions, setInstructions] = useState('');
    const [repository, setRepository] = useState('');
    const [checkedAgent, setCheckedAgent] = useState<AgentDto | null>();
    const [checking, setChecking] = useState(false);
    const [inspectionError, setInspectionError] = useState('');
    const [submitError, setSubmitError] = useState('');
    const inspection = useRef<AbortController>(undefined);
    useEffect(() => () => inspection.current?.abort(), []);

    const gitRepository = repository.trim();
    const editingDisabled = componentDisabled || saving || checking;
    const canSubmit = !editingDisabled && (gitRepository ? (!reinstall || checkedAgent !== null) : !reinstall && !!name.trim());
    const nameRequired = !gitRepository;
    const required = <span aria-hidden style={{ color: token.colorError }}>*</span>;

    const inspectRepository = async () => {
        if (!gitRepository || inspection.current || saving || componentDisabled) return;
        const controller = new AbortController();
        inspection.current = controller;
        setInspectionError('');
        setSubmitError('');
        setChecking(true);
        try {
            if (!client) throw new Error('The resource manager is unavailable.');
            const agent = await client.inspectAgentRepository(gitRepository, controller.signal);
            if (!controller.signal.aborted) setCheckedAgent(agent);
        } catch (cause) {
            if (!controller.signal.aborted) {
                setCheckedAgent(undefined);
                setInspectionError(cause instanceof Error ? cause.message : String(cause));
            }
        } finally {
            inspection.current = undefined;
            if (!controller.signal.aborted) setChecking(false);
        }
    };

    const changeRepository = (value: string) => {
        if (value.trim() !== gitRepository) {
            setCheckedAgent(undefined);
            setInspectionError('');
            setSubmitError('');
        }
        setRepository(value);
    };

    const createAgent = () => {
        if (!canSubmit || inspection.current) return;
        if (gitRepository && checkedAgent === undefined) {
            void inspectRepository();
            return;
        }
        const draft: NewAgentDto = checkedAgent ? { repository: gitRepository, importOnly: true } : {
            repository: gitRepository || undefined, name: name.trim(),
            description: description.trim() || undefined, instructions: instructions.trim() || undefined,
        };
        setSubmitError('');
        void onSubmit(draft).catch(cause => setSubmitError(cause instanceof Error ? cause.message : String(cause)));
    };

    const repositoryFeedback = checking ? <InProgressFeedback label="Checking Git repository…" />
        : inspectionError ? <Alert type="error" title={inspectionError} />
        : checkedAgent === null ? <Alert type={reinstall ? 'warning' : 'info'}
            title="Repository exists and is uninitialized."
            description={reinstall ? 'Enter a repository that contains a KIAO agent.' : 'Create will commit and push the agent draft.'} />
        : checkedAgent && <span role="status">Repository contains {checkedAgent.name}.</span>;
    const repositoryLabel = 'Git repository URL or path';
    const repositoryHelp = repositoryFeedback || (!reinstall && !gitRepository && 'Leave empty to create a local Git repository.');
    const repositoryInput = <Input id={`${formId}-repository`} autoFocus size={reinstall ? 'small' : undefined} value={repository}
        aria-label={reinstall ? repositoryLabel : undefined}
        placeholder={reinstall ? repositoryLabel : 'https://github.com/owner/agent.git'} required={reinstall} disabled={editingDisabled}
        status={inspectionError ? 'error' : undefined} aria-invalid={!!inspectionError}
        aria-describedby={repositoryHelp ? feedbackId : undefined}
        onChange={event => changeRepository(event.target.value)} onBlur={() => void inspectRepository()} onPressEnter={createAgent} />;

    return <div className={reinstall ? 'kiao-compact-form' : undefined} data-testid="agent-creator">
        <div className={reinstall ? 'kiao-form-stack' : styles.editor}>
            {submitError && <Alert type="error" title={submitError} />}
            <div className={reinstall ? 'kiao-form-stack' : styles.field}>
                {reinstall
                    ? <Tooltip title={<><strong>{repositoryLabel}</strong>. Use a URL or a path available to the resource manager. {required}</>}
                        trigger={['hover', 'focus']}>
                        {repositoryInput}
                    </Tooltip>
                    : <>
                        <label className={styles.label} htmlFor={`${formId}-repository`}>{repositoryLabel}</label>
                        {repositoryInput}
                    </>}
                {repositoryHelp && <div id={feedbackId}>{repositoryHelp}</div>}
            </div>
            {!reinstall && <>
                <div className={styles.field}>
                    <label className={styles.label} htmlFor={`${formId}-name`}>Name{nameRequired && <> {required}</>}</label>
                    <Input id={`${formId}-name`} value={checkedAgent?.name ?? name}
                        placeholder={gitRepository ? 'Repository name by default' : 'Agent name'}
                        data-testid="new-agent-name" disabled={editingDisabled} readOnly={!!checkedAgent} required={nameRequired}
                        onChange={event => setName(event.target.value)} onPressEnter={createAgent} />
                </div>
                <div className={styles.field}>
                    <label className={styles.label} htmlFor={`${formId}-description`}>Description</label>
                    <Input.TextArea id={`${formId}-description`} value={checkedAgent ? checkedAgent.description ?? '' : description}
                        placeholder="When to choose this agent…" autoSize={{ minRows: 3, maxRows: 12 }} disabled={editingDisabled} readOnly={!!checkedAgent}
                        onChange={event => setDescription(event.target.value)} data-testid="new-agent-description" />
                </div>
                <div className={styles.field}>
                    <label className={styles.label} htmlFor={`${formId}-instructions`}>Standing instructions</label>
                    <Input.TextArea id={`${formId}-instructions`} value={checkedAgent ? checkedAgent.instructions ?? '' : instructions}
                        placeholder="Standing instructions…" autoSize={{ minRows: 4, maxRows: 16 }} disabled={editingDisabled} readOnly={!!checkedAgent}
                        onChange={event => setInstructions(event.target.value)} data-testid="new-agent-instructions" />
                </div>
            </>}
            <div className={reinstall ? `${styles.actions} kiao-form-row` : styles.actions}>
                <Button onMouseDown={event => event.preventDefault()} onClick={onClose} disabled={saving}>Cancel</Button>
                <Button type="primary" onClick={createAgent} disabled={!canSubmit} loading={saving} aria-busy={saving}
                    data-testid="create-agent">
                    {reinstall ? 'Reinstall' : checkedAgent ? 'Import' : 'Create'}
                </Button>
            </div>
        </div>
    </div>;
};

export const AgentCreationModal: React.FC<{ open: boolean; reinstall?: boolean; onClose: () => void; onCreated?: (agent: AgentDto) => void }> = ({ open, reinstall, onClose, onCreated }) => {
    const { create } = useAgents();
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

    return <Modal title={reinstall ? 'Reinstall agent' : 'New agent'} width={reinstall ? undefined : 720}
        open={open} onCancel={dismiss} closable={!saving} footer={null} destroyOnHidden>
        <AgentCreatorPanel reinstall={reinstall} saving={saving} onClose={dismiss} onSubmit={submit} />
    </Modal>;
};
