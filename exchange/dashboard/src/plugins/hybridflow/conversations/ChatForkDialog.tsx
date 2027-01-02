import { useEffect, useId, useState, type ComponentProps } from 'react';
import { Checkbox, Radio, Select, theme } from 'antd';
import { WorkerError, type HarnessConversation, type HarnessConversationFork, type LinkedConversationTask } from 'kiao-worker';
import { AsyncList, Tooltip, useWorkerClient } from '@kiao-dashboard-core';
import { ChatAgentDialog } from './ChatAgentDialog';

const roles = [
    { value: 'secondary', label: 'Secondary', help: 'Keep the current primary conversation' },
    { value: 'primary', label: 'Primary', help: 'Continue the task in the fork' },
    { value: 'none', label: 'None', help: 'Create an independent conversation' },
] as const;

type Props = Pick<ComponentProps<typeof ChatAgentDialog>, 'harnesses' | 'harnessesLoading' | 'onCancel'> & {
    source: HarnessConversation;
    onConfirm: (options: HarnessConversationFork, archiveSource: boolean) => Promise<void>;
};

export function ChatForkDialog({ source, onConfirm, ...picker }: Props) {
    const worker = useWorkerClient();
    const { token } = theme.useToken();
    const labelId = useId();
    const [tasks, setTasks] = useState<LinkedConversationTask[]>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [role, setRole] = useState<typeof roles[number]['value']>('secondary');
    const [taskId, setTaskId] = useState<string>();
    const [archiveSource, setArchiveSource] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        setTasks(undefined);
        setFailed(false);
        worker.getConversationTasks(source.id, signal).then(result => {
            if (!signal.aborted) setTasks(result);
        }).catch(() => {
            if (!signal.aborted) setFailed(true);
        });
        return () => controller.abort();
    }, [worker, source.id, attempt]);

    const task = tasks?.length === 1 ? tasks[0] : tasks?.find(ref => ref.flowNodeId === taskId);
    const fixedProfile = !!task && (role === 'primary' || (role === 'secondary' && !!task.containerProfile));
    const loading = !tasks && !failed;
    return <ChatAgentDialog {...picker} title="Fork with an agent" confirmLabel="Fork conversation"
        pendingLabel="Forking conversation…" fixedContainerProfile={fixedProfile}
        initialContainerProfile={fixedProfile ? task?.containerProfile : source.containerProfile}
        initial={{ agent: source.agentVersion?.agentId, harness: source.harness, profileId: source.profileId,
            model: source.model, effort: source.effort }}
        confirmDisabled={loading || (!!tasks?.length && !task && role !== 'none')}
        onConfirm={async ({ agent, ...settings }, _draft, containerProfile) => {
            const options: HarnessConversationFork = {
                agentId: agent, ...settings,
                ...(containerProfile || source.containerProfile ? { containerProfile } : {}),
                ...(task && role !== 'none' && {
                    task: { board: task.board, flowNodeId: task.flowNodeId, primary: role === 'primary' },
                }),
            };
            try {
                await onConfirm(options, archiveSource);
            } catch (error) {
                if (options.task && error instanceof WorkerError && [404, 409].includes(error.response.status)) {
                    setAttempt(n => n + 1);
                }
                throw error;
            }
        }}>
        {busy => <div className="chat-fork-options">
            <AsyncList loading={loading} loadingLabel="Loading linked tasks…"
                error={failed && 'Could not load linked tasks. Try again to link the fork, or continue without a task.'}
                onRetry={busy ? undefined : () => setAttempt(n => n + 1)}>
                {!!tasks?.length && <div className="chat-fork-association">
                    <span id={labelId}>Task association</span>
                    <Radio.Group aria-labelledby={labelId} value={role} disabled={busy} onChange={event => setRole(event.target.value)}>
                        {roles.map(({ value, label, help }) => <Tooltip key={value} title={<strong>{help}</strong>} trigger={['hover', 'focus']}>
                            <Radio value={value}>{label}</Radio>
                        </Tooltip>)}
                    </Radio.Group>
                    {tasks.length > 1 && role !== 'none' && <Tooltip trigger={['hover', 'focus']} title={<>
                        <strong>Task to link</strong>{' '}<span aria-hidden="true" style={{ color: token.colorError }}>*</span>
                    </>}>
                        <Select aria-label="Task to link" aria-required="true" placeholder="Choose a task"
                            disabled={busy} value={task?.flowNodeId} onChange={setTaskId}
                            options={tasks.map(ref => ({ value: ref.flowNodeId, label: `${ref.title || ref.flowNodeId} · ${ref.board}`, title: '' }))} />
                    </Tooltip>}
                </div>}
            </AsyncList>
            <Tooltip title={<strong>Archive the source after forking</strong>} trigger={['hover', 'focus']}>
                <Checkbox checked={archiveSource} disabled={busy} onChange={event => setArchiveSource(event.target.checked)}>
                    Archive the source conversation
                </Checkbox>
            </Tooltip>
        </div>}
    </ChatAgentDialog>;
}
