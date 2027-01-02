import { Link } from 'react-router-dom';
import { boardUrl } from '../boardRoute';
import { Tooltip } from '@kiao-dashboard-core';
import type { FC, ReactNode } from 'react';
import { dcmsLinkOf } from 'kiao-worker';
import type { HarnessConversation, HarnessConversationDetail, HarnessOptionsEntry } from 'kiao-worker';
import { localizeNoticeDateTimes } from '@kiao-dashboard-kit/date-time';

const Detail: FC<{ label: string; children?: ReactNode }> = ({ label, children }) => (
    children == null || children === '' ? null : <><dt>{label}</dt><dd>{children}</dd></>
);

const DetailGroup: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
    <section>
        <h4>{title}</h4>
        <dl>{children}</dl>
    </section>
);

const code = (value?: string | null) => value ? <code>{value}</code> : undefined;
const namedCode = (value: string, name?: string) =>
    name && name !== value ? <>{name} · {code(value)}</> : code(value);
const date = (value?: string) => value
    ? <Tooltip title={<><strong>Timestamp</strong>: {value}</>} trigger={['hover', 'focus']}>
        <time dateTime={value} tabIndex={0}>{localizeNoticeDateTimes(value)}</time>
    </Tooltip>
    : undefined;

interface StandingInstructions {
    turnId?: string | null;
    source: string;
    text?: string;
    inputShortened?: boolean;
}

function standingInstructions(detail: HarnessConversationDetail | null, liveTurnId: string | null, persona?: string): StandingInstructions {
    if (!detail || (!detail.messages.length && detail.messageCount > 0)) {
        return { turnId: liveTurnId, source: 'Conversation transcript unavailable.' };
    }
    const last = detail.messages.findLast(message => message.role !== 'notice');
    // Select the opening prompt even when it has no instructions. An earlier turn cannot fill that gap.
    const prompt = detail.messages.findLast(message => message.role === 'user' && !message.between);
    const turnId = liveTurnId ?? last?.turnId ?? prompt?.turnId;
    if (turnId && turnId !== prompt?.turnId) {
        return { turnId, source: 'Transcript unavailable for the latest turn.' };
    }
    if (!last && !detail.running) {
        return persona?.trim()
            ? { turnId, source: 'Agent persona before the first turn', text: persona }
            : { turnId, source: 'No agent persona available.' };
    }
    const turn = { turnId, inputShortened: prompt?.truncated };
    if (!prompt?.instructions?.trim()) {
        return { ...turn, source: 'No standing instructions recorded for the latest turn.' };
    }
    if (prompt.truncated && !prompt.instructionsComplete) {
        return { ...turn, source: 'The full standing instructions for the latest turn are unavailable.' };
    }
    return {
        ...turn,
        source: 'Recorded by the worker for the latest turn',
        text: prompt.instructions,
    };
}

export const ChatConversationDetails: FC<{
    conversation: HarnessConversation;
    detail: HarnessConversationDetail | null;
    liveTurnId: string | null;
    harnessOptions: HarnessOptionsEntry;
}> = ({ conversation, detail, liveTurnId, harnessOptions }) => {
    const agent = conversation.agentVersion;
    const agentName = agent?.name || agent?.agentId;
    const release = agent?.draftId ? 'Local draft' : agent?.tag || (agent?.version && `v${agent.version}`);
    const harnessName = harnessOptions.label || conversation.harness;
    const profile = harnessOptions.profiles?.find(entry => entry.id === conversation.profileId);
    const model = conversation.model || agent?.resolvedModel;
    const modelOption = (profile?.models ?? harnessOptions.models).find(entry => entry.value === model);
    const effort = (modelOption?.efforts ?? harnessOptions.efforts).find(entry => entry.value === conversation.effort);
    const permission = harnessOptions.permissionModes.find(entry => entry.value === conversation.permissionMode);
    const instructions = standingInstructions(detail, liveTurnId, agent?.instructions);
    const locations = detail?.locations;
    const preview = [agentName, release, harnessName, modelOption?.label || model].filter(Boolean).join(' · ');

    return (
        <details className="chat-conversation-details" data-testid="conversation-details">
            <Tooltip title={<><strong>Conversation details</strong>{preview && <>: {preview}</>}</>} trigger={['hover', 'focus']}>
            <summary>
                <span>Conversation details</span>
                <span className="chat-conversation-details__preview">{preview}</span>
            </summary></Tooltip>
            <div className="chat-conversation-details__body">
                <DetailGroup title="Agent">
                    <Detail label="Name">{agentName || 'Agent snapshot unavailable'}</Detail>
                    <Detail label="Agent ID">{code(agent?.agentId)}</Detail>
                    <Detail label="Version">{release}</Detail>
                    <Detail label="Published">{agent?.draftId ? undefined : date(agent?.publishedAt)}</Detail>
                    <Detail label="Repository">{code(agent?.repository)}</Detail>
                    <Detail label="Commit">{code(agent?.commit)}</Detail>
                    <Detail label="Draft ID">{code(agent?.draftId)}</Detail>
                    <Detail label="Dependency lock">{code(agent?.lockDigest)}</Detail>
                    <Detail label="Description">{agent?.description}</Detail>
                </DetailGroup>
                <DetailGroup title="Execution defaults">
                    <Detail label="Harness">{namedCode(conversation.harness, harnessName)}</Detail>
                    <Detail label="Model">{model ? namedCode(model, modelOption?.label) : 'Harness default'}</Detail>
                    <Detail label="Execution profile">{conversation.containerProfile}</Detail>
                    <Detail label="Profile">{conversation.profileId && namedCode(conversation.profileId, profile?.name)}</Detail>
                    <Detail label="Reasoning effort">{effort?.label || conversation.effort || 'Harness default'}</Detail>
                    <Detail label="Thinking">{conversation.thinking ? 'On' : 'Off'}</Detail>
                    <Detail label="Permissions">{permission?.label || conversation.permissionMode}</Detail>
                </DetailGroup>
                <DetailGroup title="Conversation">
                    <Detail label="Conversation ID">{code(conversation.id)}</Detail>
                    {conversation.board && <Detail label="Created for board">
                        <Link to={boardUrl(conversation.board)}>{conversation.board}</Link>
                    </Detail>}
                    {conversation.task && <Detail label="Created for task">
                        <Link to={boardUrl(conversation.task.board, conversation.task.flowNodeId)}>{conversation.task.flowNodeId}</Link>
                    </Detail>}
                    <Detail label="Harness session">
                        {code(conversation.sessionId) ?? (conversation.sessionLost
                            ? 'Lost · starts again on the next turn'
                            : 'Awaiting a session')}
                    </Detail>
                    <Detail label="Latest turn ID">{code(instructions.turnId)}</Detail>
                    {instructions.inputShortened && <Detail label="Saved input">Part of the latest turn’s input was shortened for storage.</Detail>}
                    <Detail label="Created">{date(conversation.createdAt)}</Detail>
                    <Detail label="Forked from">{code(conversation.forkedFrom)}</Detail>
                    <Detail label="Fork message ID">{code(conversation.forkedFromMessage)}</Detail>
                </DetailGroup>
                <DetailGroup title="Files on the worker">
                    <Detail label="Conversation folder (DCMS link)">{code(dcmsLinkOf(conversation.folder))}</Detail>
                    <Detail label="Working directory">{code(locations?.workingDirectory)}</Detail>
                    <Detail label="Conversation directory">{code(locations?.conversationDirectory)}</Detail>
                    <Detail label="Metadata">{code(locations?.metadataFile)}</Detail>
                    <Detail label="Transcript">{code(locations?.transcriptFile)}</Detail>
                    <Detail label="Turn traces">{code(locations?.turnTracesDirectory)}</Detail>
                    <Detail label="Raw protocol tracing">{conversation.traceStream ? 'On' : 'Off'}</Detail>
                    <Detail label="Attachment storage">{code(locations?.attachmentsDirectory)}</Detail>
                </DetailGroup>
                <section className="chat-conversation-details__instructions">
                    <h4>Standing instructions</h4>
                    <div className="chat-conversation-details__source">{instructions.source}</div>
                    {instructions.text && <p>{instructions.text}</p>}
                </section>
            </div>
        </details>
    );
};
