import React, { memo, useState } from 'react';
import { BranchesOutlined, InfoCircleOutlined, RobotOutlined } from '@ant-design/icons';
import { CopyTextButton, IconButton, ConfiguredMarkdown, zoomable, Tooltip } from '@kiao-dashboard-core';
import { localizeNoticeDateTimes } from '@kiao-dashboard-kit/date-time';
import type { ChatMessage, MessageBlock, SubagentDetail, ToolUse } from './chatMessages';
import { ChatSentAttachments } from './ChatAttachments';
import type { StickToBottom } from '@kiao-dashboard-core';

const usageNotice = /^(?:API Error\b|Claude(?: AI)? usage limit reached\b|You[’'](?:ve hit your|re out of usage credits)\b|Your (?:usage window resets|usage allocation has been|group[’']s usage limit)\b)/i;

/** One run of prose the model wrote, rendered the way the CMS renders every other document it holds. */
const ReplyMarkdown = memo(function ReplyMarkdown({ folder, children }: { folder: string; children: string }) {
    return (
        <div className="chat-text-block" {...zoomable}>
            <ConfiguredMarkdown className="chat-message-markdown" documentFolder={folder}>
                {usageNotice.test(children.trim()) ? localizeNoticeDateTimes(children) : children}
            </ConfiguredMarkdown>
        </div>
    );
});

const ToolUseIndicator: React.FC<{ toolUses: ToolUse[] }> = ({ toolUses }) => (
    <div className="chat-tool-uses">
        {toolUses.map((t, i) => (
            <Tooltip key={i} title={<><strong>Tool call</strong>: {t.summary}</>} trigger={['hover', 'focus']}><span className="chat-tool-use-badge" tabIndex={0}>
                🔧 {t.summary}
            </span></Tooltip>
        ))}
    </div>
);

/** One tool call where it happened. */
const ToolUseBlock: React.FC<{ tool: ToolUse }> = ({ tool }) => {
    const [open, setOpen] = useState(false);
    if (!tool.detail) {
        return <ToolUseIndicator toolUses={[tool]} />;
    }
    return (
        <div className="chat-tool-uses">
            <Tooltip title={<><strong>Tool call</strong>: {tool.summary}</>} trigger={['hover', 'focus']}><button
                type="button"
                className="chat-tool-use-badge chat-tool-use-badge--openable"
                aria-expanded={open}
                onClick={() => setOpen(o => !o)}
            >
                🔧 {tool.summary}
            </button></Tooltip>
            {open && <pre className="chat-tool-detail">{tool.detail}</pre>}
        </div>
    );
};

/** Where the model stopped to reason, collapsed. **The text is normally empty, and that is the CLI's. */
const ThinkingBlock: React.FC<{ text: string }> = ({ text }) => {
    const [open, setOpen] = useState(false);
    const toggle = (
        <button
            type="button"
            className="chat-thinking-toggle"
            aria-expanded={open}
            disabled={!text}
            onClick={() => setOpen(o => !o)}
        >
            💭 {text ? `Thought · ${text.length} characters` : 'Thought'}
        </button>
    );
    return (
        <div className="chat-thinking">
            <Tooltip title={text ? undefined : <><strong>Thought</strong>: The CLI records that the model reasoned here. It does not disclose the reasoning itself.</>} trigger={['hover', 'focus']}>
                {/* A disabled button fires no mouse events, so the tooltip would never open on it directly — the span carries the hover. */}
                {text ? toggle : <span style={{ display: 'inline-block' }}>{toggle}</span>}
            </Tooltip>
            {open && text && <div className="chat-thinking-text">{text}</div>}
        </div>
    );
};

/** One delegation where it happened, collapsed: who was asked and to do what on the toggle line,. */
const SubagentBlock: React.FC<{ text: string; subagent: SubagentDetail; folder: string }> = ({ text, subagent, folder }) => {
    const [open, setOpen] = useState(false);
    const thoughts = subagent.blocks.filter(block => block.kind === 'thinking').length;
    const tools = subagent.blocks.filter(block => block.kind === 'tool_use').length;
    const counts = [
        thoughts === 1 ? '1 thought' : thoughts > 1 ? `${thoughts} thoughts` : '',
        tools === 1 ? '1 tool' : tools > 1 ? `${tools} tools` : '',
    ].filter(Boolean).join(', ');
    const headline = ['🤖 Subagent', subagent.role, subagent.status].filter(Boolean).join(' · ');
    // What the child was asked: its objective, or the parent's line where it never said more.
    const asked = subagent.objective || text;
    const expandable = subagent.blocks.length > 0 || !!subagent.result;
    return (
        <div className="chat-subagent">
            <Tooltip title={subagent.childSessionId && <><strong>Child session</strong>: {subagent.childSessionId}</>} trigger={['hover', 'focus']}>
            <button
                type="button"
                className="chat-subagent-toggle"
                aria-expanded={open}
                disabled={!expandable}
                onClick={() => setOpen(o => !o)}
            >
                {headline}{counts ? ` · ${counts}` : ''}
            </button></Tooltip>
            {asked && <div className="chat-subagent-objective">{asked}</div>}
            {open && expandable && (
                <div className="chat-subagent-body">
                    {subagent.result && <ReplyMarkdown folder={folder}>{subagent.result}</ReplyMarkdown>}
                    <MessageBlocks blocks={subagent.blocks} folder={folder} />
                    {subagent.truncated && (
                        <div className="chat-subagent-truncated">
                            Showing the most recent of a longer transcript.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

const MessageBlockView = memo(function MessageBlockView({ block, folder }: { block: MessageBlock; folder: string }) {
    if (block.kind === 'tool_use') return <ToolUseBlock tool={block} />;
    if (block.kind === 'thinking') return <ThinkingBlock text={block.text} />;
    if (block.kind === 'subagent') return <SubagentBlock text={block.text} subagent={block.subagent} folder={folder} />;
    return <ReplyMarkdown folder={folder}>{block.text}</ReplyMarkdown>;
});

const MessageBlocks: React.FC<{ blocks: MessageBlock[]; folder: string }> = ({ blocks, folder }) => (
    <>
        {blocks.map((block, i) => <MessageBlockView key={i} block={block} folder={folder} />)}
    </>
);

const StreamingDot: React.FC = () => (
    <span className="chat-streaming-dots">
        <span /><span /><span />
    </span>
);

const EndMarkers: React.FC<{ message: ChatMessage }> = ({ message }) => {
    // A prompt record is flagged for a shortened briefing or other turn input, which the conversation
    // details already report, and a cut to its own text carries the worker's inline marker.
    const replyTruncated = message.role === 'assistant' && message.truncated;
    if (!message.interrupted && !replyTruncated && !message.pending) return null;
    return (
        <div className="chat-message-markers">
            {message.pending && (
                <span aria-label="The service has not taken this message yet." className="chat-message-marker">
                    not sent
                </span>
            )}
            {message.interrupted && (
                <span aria-label="The turn was stopped before it finished." className="chat-message-marker">
                    interrupted
                </span>
            )}
            {replyTruncated && (
                <Tooltip title={<>
                    <strong>Transcript shortened</strong>
                    {': Part of the '}
                    <strong>reply history</strong>
                    {' exceeded the storage limit.'}
                </>} trigger={['hover', 'focus']}>
                    <span className="chat-message-marker" tabIndex={0}>
                        truncated
                    </span>
                </Tooltip>
            )}
        </div>
    );
};

/**
 * Where a conversation branches, asked of the prompt it branches at.
 * It lives on the message and not in the switcher's row of actions because *where* is the whole of.
 */
const ForkFromHere: React.FC<{ onFork: () => void }> = ({ onFork }) => (
    <IconButton
        label="Fork conversation from here"
        tooltip={<><strong>Fork from here</strong>: Copy the preceding messages to a new conversation and start again from this message.</>}
        icon={<BranchesOutlined />}
        onClick={onFork}
    />
);

/**
 * The message as it was written, before the renderer drew it: a reply contributes its runs of prose
 * in order, without the reasoning and tool calls that happened between them.
 */
const markdownSourceOf = (message: ChatMessage): string => {
    const prose = message.blocks
        ?.filter(block => block.kind === 'text')
        .map(block => block.text)
        .join('\n\n');
    return prose || message.content;
};

/** Which messages a conversation can be forked from: a prompt of its own, recorded, and settled. */
const isBranchPoint = (message: ChatMessage): boolean =>
    message.role === 'user' && !message.between && !message.pending && !message.isStreaming;

const MessageBubble = memo(function MessageBubble({ message, folder, onFork }: {
    message: ChatMessage;
    folder: string;
    onFork?: (message: ChatMessage) => void;
}) {
    if (message.role === 'notice') {
        return (
            <div className="chat-message chat-message--notice">
                <div className="chat-notice">
                    <InfoCircleOutlined /> <span>{localizeNoticeDateTimes(message.content)}</span>
                </div>
            </div>
        );
    }

    const isUser = message.role === 'user';
    // A between is a user message that landed *inside* a turn instead of starting one.
    const between = isUser && message.between;
    // A reply recorded in order renders in order.
    const ordered = !isUser && message.blocks !== undefined;
    const markdown = markdownSourceOf(message);
    const fork = onFork ? () => onFork(message) : undefined;
    return (
        <div className={`chat-message chat-message--${message.role}`
            + `${message.pending ? ' chat-message--pending' : ''}`
            + `${between ? ' chat-message--between' : ''}`}
        >
            <div className="chat-message-bubble">
                {between && (
                    <div className="chat-message-markers chat-message-markers--above">
                        <Tooltip title={<><strong>Sent mid-turn</strong>: The harness received this message at the next step of the same turn.</>} trigger={['hover', 'focus']}>
                            <span className="chat-message-marker">
                                said mid-turn
                            </span>
                        </Tooltip>
                    </div>
                )}
                {!ordered && message.toolUses && message.toolUses.length > 0 && (
                    <ToolUseIndicator toolUses={message.toolUses} />
                )}
                {ordered ? (
                    <MessageBlocks blocks={message.blocks!} folder={folder} />
                ) : isUser ? (
                    <div className="chat-message-text" {...zoomable}>{message.answerText ?? message.content}</div>
                ) : (
                    <ReplyMarkdown folder={folder}>{message.content || ''}</ReplyMarkdown>
                )}
                {/* What the user handed this turn, under what they typed — a conversation about a screenshot is unreadable a week later. */}
                <ChatSentAttachments attachments={message.attachments} />
                {!!message.queue?.length && <div className="chat-queue" data-testid="chat-queue">
                    {message.queue.map(item => <div key={item.id}><strong>{item.state}</strong> · {item.text}</div>)}
                </div>}
                {message.isStreaming && <StreamingDot />}
                {(message.execution || message.usage) && <div className="chat-message-markers" data-testid="chat-turn-details">
                    {message.execution && <span>{message.execution.provider}/{message.execution.model} · {message.execution.effort}</span>}
                    {message.usage && <span>
                        {message.usage.scope === 'session' ? 'Session' : 'Turn'}
                        {message.usage.inputTokens !== undefined && ` · ${message.usage.inputTokens.toLocaleString()} input tokens`}
                        {message.usage.outputTokens !== undefined && ` · ${message.usage.outputTokens.toLocaleString()} output tokens`}
                        {message.usage.totalCostUSD !== undefined && ` · $${message.usage.totalCostUSD.toFixed(6)}`}
                    </span>}
                </div>}
                <EndMarkers message={message} />
                {message.failureReason && <div className="chat-notice" role="status">
                    <InfoCircleOutlined /> <span>{localizeNoticeDateTimes(message.failureReason)}</span>
                </div>}
            </div>
            {(markdown || fork) && (
                <div className="chat-message-actions">
                    {markdown && <CopyTextButton text={markdown} label="Copy message as markdown"
                        errorMessage="Could not copy the message" tooltip />}
                    {fork && <ForkFromHere onFork={fork} />}
                </div>
            )}
        </div>
    );
});

interface TranscriptMessagesProps {
    messages: ChatMessage[];
    folder: string;
    onFork?: (message: ChatMessage) => void;
}

// Memoize the set of recorded messages separately from the updates to the current turn.
const TranscriptMessages = memo(function TranscriptMessages({ messages, folder, onFork }: TranscriptMessagesProps) {
    return messages.map(message => (
        <MessageBubble key={message.id} message={message} folder={folder} onFork={isBranchPoint(message) ? onFork : undefined} />
    ));
});

/** The conversation intro and messages scroll together. */
export const ChatMessageList = memo(function ChatMessageList({ messages, liveMessages, stick, folder, conversationId, intro, onFork }: TranscriptMessagesProps & {
    liveMessages?: ChatMessage[];
    stick?: StickToBottom;
    conversationId: string | null;
    intro?: React.ReactNode;
}) {
    return (
        <div className="chat-messages-area" ref={stick?.ref} onScroll={stick?.onScroll}>
            {intro}
            {messages.length === 0 && conversationId === null && (
                <div className="chat-empty-state">
                    <RobotOutlined className="chat-empty-icon" />
                    <p>Choose an agent with New conversation or write a message to start.</p>
                </div>
            )}
            <TranscriptMessages messages={messages} folder={folder} onFork={onFork} />
            {liveMessages && <TranscriptMessages messages={liveMessages} folder={folder} onFork={onFork} />}
        </div>
    );
});
