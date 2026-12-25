import { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, Modal } from 'antd';
import type { HarnessConversation } from 'kiao-worker';
import { message, Tooltip, useFileBrowsingPersistenceContext, useWorkerClient } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { useHybridflowClient, type BoardSummary } from '../service';
import { useAgents } from '../Agents-ctx';
import { useHarnessOptions } from '../useHarnessOptions';
import { effortProblem, effortsForSelection, withSettings } from '../flowNodeSettings';
import { settingsHarness } from '../flowNodeType';
import { boardConversationLink } from '../conversations/boardConversationLink';
import { useChatPreflight } from '../conversations/useChatPreflight';
import { useChatSocketContext } from '../conversations/ChatSocket-ctx';
import { useConversationRegistry } from '../conversations/useChatConversations';
import { useShowChat } from '../conversations/ChatShow-ctx';
import { startBoardSession } from '../interactive/boardSession';
import { RequiredMark } from './FlowNodeControls';
import { AISettingsEditor } from './FlowNodeMetaEditor';
import styles from '../Hybridflow.module.css';

function primaryProblem(chat?: HarnessConversation) {
    if (!chat) return 'The primary conversation is missing. Choose another in Board settings → Options.';
    if (chat.archived) return 'Restore the primary conversation in Board settings → Options.';
    if (!chat.agentVersion || !chat.model || !chat.effort || !chat.permissionMode) {
        return 'The primary conversation has incomplete settings. Choose another in Board settings → Options.';
    }
}

export default function InteractiveBoardDialog({ board, close }: { board: BoardSummary; close: () => void }) {
    const { registry, loading, listFailed, refresh } = useConversationRegistry(!!board.chat);
    const primary = registry.find(entry => entry.id === board.chat);
    const problem = board.chat && !loading && !listFailed && primaryProblem(primary);
    const latestPrimary = useRef(primary);
    latestPrimary.current = primary;
    const { setInteractive, waitForBoardWrites, updateBoardSummary } = useHybridflow();
    const client = useHybridflowClient();
    const worker = useWorkerClient();
    const { currentPath } = useFileBrowsingPersistenceContext();
    const socket = useChatSocketContext();
    const showChat = useShowChat();
    const canStart = useChatPreflight();
    const { agents } = useAgents();
    const { optionsFor } = useHarnessOptions();
    const [settings, setSettings] = useState(board.aiDefaults ?? {});
    const [instructions, setInstructions] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const field = useId();
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const { agent, model, profileId, effort, permission } = settings;
    const harness = settingsHarness(settings, agents);
    const own = optionsFor(harness);
    const available = agents.some(one => one.id === agent && !one.archived && one.published?.harnesses.includes(harness));
    const configured = available && (model || (harness === 'pi' && profileId)) && effort && permission
        && !effortProblem(harness, effortsForSelection(own, profileId, model), effort);
    const offline = socket.socketState !== 'open';
    const disabled = offline || !client || !instructions.trim()
        || (board.chat ? loading || listFailed || !!problem : !configured);

    const start = async () => {
        if (busy || disabled || !client) return;
        setBusy(true);
        setError('');
        try {
            if (!await waitForBoardWrites()) throw new Error('The board could not be saved. Check your edits and try again.');
            if (!mounted.current) return;
            let conversation: HarnessConversation;
            if (board.chat) {
                if (!primary || !await canStart(primary.harness, primary.containerProfile)) return;
                conversation = primary;
            } else {
                if (!agent || !await canStart(harness) || !mounted.current) return;
                conversation = await worker.createHarnessConversation({
                    agentId: agent, harness, profileId, model, effort, folder: currentPath,
                    ...boardConversationLink(board.id, settings),
                });
            }
            if (!mounted.current) return;
            const snapshot = await client.board(board.id);
            if (!mounted.current) return;
            // Creating a direct link adds a secondary conversation. Never displace a concurrent choice.
            if (!board.chat && !snapshot.board.chat) {
                snapshot.board = await client.patchBoard(board.id, {
                    conversation: { action: 'promote', id: conversation.id },
                }, snapshot.board.revision);
            }
            if (!mounted.current) return;
            updateBoardSummary(snapshot.board);
            if (snapshot.board.chat !== conversation.id) {
                throw new Error('The primary conversation changed. Check the selection and try again.');
            }
            // The turn may have finished, or opened a form, while preflight and the board read ran.
            if (board.chat) {
                const latest = latestPrimary.current;
                if (!latest || latest.id !== board.chat || latest.archived) {
                    throw new Error('Check the primary conversation in Board settings → Options and try again.');
                }
                conversation = latest;
            }
            const session = startBoardSession({
                snapshot, conversation, instructions, socket, worker,
                onProblem: reason => {
                    setInteractive(null);
                    message.error(`Interactive mode stopped. ${reason}`);
                },
            });
            if (!session) return;
            setInteractive(session);
            close();
            showChat(conversation);
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            if (mounted.current) setBusy(false);
        }
    };

    return <Modal open title="Start interactive mode" onCancel={close} onOk={start} width={580}
        okText={busy ? 'Starting…' : 'Start'} okButtonProps={{ disabled, loading: busy }}
        cancelButtonProps={{ disabled: busy }} closable={false} keyboard={!busy} mask={{ closable: !busy }}>
        <div className={styles.interactiveForm}>
            <label htmlFor={field}>Instructions pour l'agent<RequiredMark /></label>
            <Tooltip trigger={['hover', 'focus']} title={<><strong>Instructions pour l'agent</strong><RequiredMark /></>}>
                <Input.TextArea id={field} required autoFocus value={instructions} disabled={busy}
                    autoSize={{ minRows: 4, maxRows: 10 }} onChange={event => setInstructions(event.target.value)} />
            </Tooltip>
            {board.chat ? <div>
                <strong>Primary conversation</strong> · {primary?.title || board.chat}
                {primary && <div>{[primary.agentVersion?.name, primary.model, primary.effort, primary.permissionMode].filter(Boolean).join(' · ')}</div>}
                {listFailed && <div role="alert">Could not load conversations. <Button size="small" onClick={refresh}>Try again</Button></div>}
                {problem && <div role="alert">{problem}</div>}
                {(primary?.running || primary?.pendingFormId) && <div>Messages will wait until the conversation is available.</div>}
            </div> : <div className={styles.interactiveSettings} role="group" aria-label="New primary conversation">
                <strong>New primary conversation</strong>
                <AISettingsEditor settings={settings} readOnly={busy}
                    onChange={changes => setSettings(held => withSettings(held, changes))} />
                {!configured && <div>Choose a published agent, model or Pi profile, effort and permission mode.</div>}
            </div>}
            {offline && <div role="alert">Waiting for the conversation service to reconnect…</div>}
            {error && <Alert type="error" showIcon title="Could not start interactive mode" description={error} />}
        </div>
    </Modal>;
}
