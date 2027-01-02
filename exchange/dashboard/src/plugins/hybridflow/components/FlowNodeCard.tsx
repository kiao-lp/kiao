import React from 'react';
import AntdIcon from '@ant-design/icons/es/components/AntdIcon';
import type { MenuProps } from 'antd';
import {
    ArrowRightOutlined, BlockOutlined, ClockCircleOutlined,
    CodeOutlined, CopyOutlined, DeleteOutlined, ExclamationCircleOutlined,
    GroupOutlined, LoadingOutlined,
    MessageOutlined, PlayCircleOutlined,
    ScissorOutlined, StopOutlined, SwapOutlined, SyncOutlined,
} from '@ant-design/icons';
import { CardSurface, ConfiguredMarkdown, ContextMenu, IconButton, Tooltip } from '@kiao-dashboard-core';
import { useTagsUi } from '@kiao-dashboard-kit/capabilities';
import { useAgents } from '../Agents-ctx';
import { checkAiTaskContext } from '../aiTaskContext';
import { flowNodeConfigurationIssues, flowNodeInput, type BoardContent, type FlowNode, type Workflow } from '../boardContent';
import type { BoardGroup, SchemaValueDto } from '../service/types';
import type { BoardsByFolder, MoveTarget } from '../boardFolders';
import { readLimiter } from '../flowNodeLimiter';
import { usageConditionLabel } from '../flowNodeHarnessUsage';
import { scheduleLabel } from '../flowNodeSchedule';
import { hasLegacyHarness } from '../flowNodeSettings';
import { READY, STATUS_LABELS, FlowNodeStatus, WAITING_REFRESH } from '../flowNodeStatus';
import { STATUS_GLYPH } from '../flowNodeStatusGlyph';
import { brokenTransition, TransitionMode } from '../flowNodeSuccess';
import { SCRIPT_TYPES } from '../flowNodeSystemScript';
import {
    FLOW_NODE_TYPE_LABELS, isManualTask, isTask, isStartEvent, isTerminalEvent, isWaitingEvent, FlowNodeType,
    PARALLEL_GATEWAY, splits, TASK_TYPES, type TaskType, usesSuccessorList,
} from '../flowNodeType';
import {
    symbolKindOf, CARD_ICONS, BranchGlyph, KiaoReadyGlyph, RoleGlyph, limiterFontSize, DIAMOND_SIDE, DIAMOND_WRAP_HEIGHT, EVENT_DIAMETER, EVENT_WRAP_HEIGHT,
} from '@kiao-dashboard-kit/board-drawing';
import { FLOW_NODE_AGENT_LABEL_ATTRIBUTE, FLOW_NODE_ID_ATTRIBUTE } from '../boardDom';
import { ARRANGE_SERPENTINE_LABEL, START_TASK_CONVERSATION_LABEL } from '../constants';
import { hasContextReference, renderNodeContext } from '../nodeContext';
import { retryClock, type FlowNodeRun } from '../usePlayFlowNode';
import { ConversationMenu, type ConversationMenuLink } from './ConversationMenu';
import { moveToBoardItem } from './moveToBoardItem';
import styles from '../Hybridflow.module.css';

/** The card's play state and available commands. */
export interface FlowNodePlayProps {

    state: 'idle' | 'starting' | FlowNodeRun['state'];

    retryAt?: number | null;

    chainRun?: string | null;

    onPlay?: () => void;
    resuming?: boolean;

    onStop?: () => void;
}

/** What the card's right-click menu does. */
export interface FlowNodeMenuProps {

    onStartConversation?: () => void;

    onClone: () => void;
    onSerpentine?: () => void;

    onConvertType?: (type: TaskType) => void;

    onCopy: () => void;

    onCut: () => void;

    onRemove: () => void;

    copying: number;

    cutting: number;

    removing: number;

    moveTargets?: BoardsByFolder<MoveTarget>;

    onMove?: (target: MoveTarget) => void;

    moving?: number;

    onCreateWorkflow?: () => void;

    creating?: number;
}

/** What a flow node hands on to when it comes back an answer, as the card's knob reads it out. */
export interface FlowNodeWorkProps {
    onWork: () => void;
}

export interface FlowNodeNextProps {
    title: string;
}

export type FlowNodeSessionLink = ConversationMenuLink;

/** The card's knob, and what this card is party to while a chain is being drawn on the board. */
export interface FlowNodeChainProps {

    knobProps: {
        onPointerDown: React.PointerEventHandler<HTMLElement>;
        onPointerMove: React.PointerEventHandler<HTMLElement>;
        onPointerUp: React.PointerEventHandler<HTMLElement>;
        onPointerCancel: React.PointerEventHandler<HTMLElement>;
        onLostPointerCapture: React.PointerEventHandler<HTMLElement>;
    };
    source: boolean;
    target: boolean;
}

interface FlowNodeCardProps {
    flowNode: FlowNode;
    boardGroup?: BoardGroup | null;
    board?: Pick<BoardContent, 'flowNodes'>;
    schemas?: readonly SchemaValueDto[];
    workflow?: Workflow;
    roles?: ReadonlyMap<string, string>;

    next: FlowNodeNextProps | null;

    chain: FlowNodeChainProps | null;

    sessions: FlowNodeSessionLink[];

    selected: boolean;
    play: FlowNodePlayProps | null;
    work?: FlowNodeWorkProps | null;
    menu: FlowNodeMenuProps;
    onOpen: () => void;

    onMark: () => void;

    onKeyDown: React.KeyboardEventHandler<HTMLElement>;

    cardClass: string | undefined;
    dragProps: {
        onPointerDown: React.PointerEventHandler<HTMLElement>;
        onPointerMove: React.PointerEventHandler<HTMLElement>;
        onPointerUp: React.PointerEventHandler<HTMLElement>;
        onPointerCancel: React.PointerEventHandler<HTMLElement>;
        onLostPointerCapture: React.PointerEventHandler<HTMLElement>;
    };
}

/** What the knob shows of the way the card ends: not that a chain leaves it — the knob being tied says. */
const MODE_GLYPH: Record<TransitionMode, React.ReactNode> = {
    continue: <ArrowRightOutlined />,
    end: <ScissorOutlined />,
};

export const CHAIN_HELP = 'Drag to connect. Drop on this card or on empty space to disconnect.';

export const BRANCH_CHAIN_HELP = 'Drag to add a branch. Remove branches in the panel.';

/** What the card says of a mode nothing on it can honour — the settings naming no turn to play. */
export const BROKEN_NOTE = 'Nothing here can play it.';

const TYPE_CHIP_LABEL: Partial<Record<FlowNodeType, (flowNode: FlowNode) => string>> = {
    call: node => node.call?.wait ? 'Wait for chain' : 'Continue immediately',
    shutdown: () => 'shutdown',
    scheduler: flowNode => scheduleLabel(flowNode.at, flowNode.duration),
    'harness-usage': flowNode => usageConditionLabel(flowNode.harnessUsage),
};

export { BranchGlyph, RoleGlyph };

/** Ant Design adds the menu spacing class to the icon element, so the glyph forwards it. */
export const HybridTaskGlyph: React.FC<{ className?: string; style?: React.CSSProperties }> = ({ className, style }) => (
    <span className={className ? `${styles.hybridTaskGlyph} ${className}` : styles.hybridTaskGlyph} style={style} aria-hidden="true">
        <AntdIcon icon={CARD_ICONS.human} />
        <AntdIcon icon={CARD_ICONS.ai} />
    </span>
);

/** Kind marks in the title line and in machine shapes. */
const TYPE_MARK: Partial<Record<FlowNodeType, React.ReactNode>> = {
    ...Object.fromEntries(Object.entries(CARD_ICONS).map(([type, icon]) => [type, <AntdIcon icon={icon} aria-hidden="true" />])),
    hybrid: <HybridTaskGlyph />,
    [PARALLEL_GATEWAY]: <BranchGlyph size={36} />,
    'exclusive-gateway': <BranchGlyph size={36} cross />,
    role: <RoleGlyph size={54} />,
};

/** What the mark says of itself, since it is the whole of what the card says about its kind. */
export const MARK_HELP: Partial<Record<FlowNodeType, string>> = {
    ai: 'AI task',
    human: 'Somebody does this one by hand',
    hybrid: 'Hybrid AI/Human task',
    call: 'Call task',
    'system-script': 'Script',
    value: 'Value',
    start: 'Start event',
    end: 'End event',
    shutdown: 'Turns the machine off',
    scheduler: 'Waits for a duration or datetime, or starts the next node on a recurring schedule',
    'harness-usage': 'Harness usage',
    [PARALLEL_GATEWAY]: 'Parallel gateway. Waits for all incoming branches, then starts outgoing branches in parallel.',
    'exclusive-gateway': 'Continues on each arrival, following the first matching route when configured',
    limiter: 'Limiter',
    role: 'Role',
};

/** Status colour on the whole border. */
const STATUS_BORDER: Record<FlowNodeStatus, string> = {
    draft: styles.cardDraft,
    ready: styles.cardReady,
    todo: styles.cardTodo,
    blocked: styles.cardBlocked,
    running: styles.cardRunning,
    'waiting-refresh': styles.cardWaitingRefresh,
    interrupted: styles.cardInterrupted,
    done: styles.cardDone,
    error: styles.cardFailed,
};

/** Same colours as the card border, as the symbol's ring. */
const SYMBOL_RING: Record<FlowNodeStatus, string> = {
    draft: styles.symbolDraft,
    ready: styles.symbolReady,
    todo: styles.symbolTodo,
    blocked: styles.symbolBlocked,
    running: styles.symbolRunning,
    'waiting-refresh': styles.symbolWaitingRefresh,
    interrupted: styles.symbolInterrupted,
    done: styles.symbolDone,
    error: styles.symbolError,
};

const STATUS_TONE: Record<FlowNodeStatus, string> = {
    draft: styles.cardStateDraft,
    ready: styles.cardStateReady,
    todo: styles.cardStateTodo,
    blocked: styles.cardStateBlocked,
    running: styles.cardStateRunning,
    'waiting-refresh': styles.cardStateWaitingRefresh,
    interrupted: styles.cardStateInterrupted,
    done: styles.cardStateDone,
    error: styles.cardStateBad,
};

/** One flow node. */
export const FlowNodeCard: React.FC<FlowNodeCardProps> = ({
    flowNode, board, boardGroup, schemas = [], workflow, roles, next, chain, selected, play, work, menu, onOpen, onMark, onKeyDown, sessions,
    cardClass, dragProps,
}) => {
    // The chips are whatever plugin owns the store's tags; in an assembly without one they draw nothing, and a card simply wears no.
    const { TagChips } = useTagsUi();
    const { agents, loading: agentsLoading, error: agentsError } = useAgents();
    const state = play?.state ?? 'idle';
    const starting = state === 'starting';
    const running = state !== 'idle';
    const playing = state === 'playing';
    const mode = flowNode.onSuccess.mode;
    const broken = brokenTransition(flowNode.onSuccess, flowNode.settings);

    const { type, settings } = flowNode;
    const neutralReady = flowNode.repeatable && flowNode.status === READY;
    const agentName = agents.find(agent => agent.id === settings.agent)?.name;
    const agentLabel = agentName ?? (hasLegacyHarness(settings) ? settings.model : undefined);
    const label = type === 'ai' ? agentLabel
        : isManualTask(type) ? flowNode.assignee || undefined
            : TYPE_CHIP_LABEL[type]?.(flowNode);
    const configurationIssues = flowNodeConfigurationIssues(flowNode, board);
    const context = {
        board: boardGroup, workflow, roles,
        get input() { return board && flowNodeInput(board, flowNode); },
    };
    const contextCheck = type === 'ai' && !(flowNode.status === 'interrupted' &&
        (flowNode.repeatable ? play?.resuming : flowNode.chat))
        ? checkAiTaskContext(flowNode, context, board?.flowNodes ?? [], schemas) : undefined;
    if (contextCheck && contextCheck !== 'pending-input') configurationIssues.push(contextCheck);
    if (type === 'ai' && settings.agent && agentLabel === undefined) {
        configurationIssues.unshift(agentsLoading
            ? { label: 'Agent list', description: 'is loading.' }
            : agentsError
                ? { label: 'Agent list', description: 'could not be loaded.' }
                : { label: 'Selected agent', description: 'is unavailable. Choose another agent.' });
    }
    const invalid = configurationIssues.length > 0;
    const showStatus = !isTask(type) || boardGroup?.showStatuses !== false;
    const showRunningIcon = playing && showStatus;
    const runningAgent = agentName ?? settings.model;
    const chipLabel = type === 'ai' && boardGroup?.showAgents === false ? undefined
        : playing && type === 'ai' ? runningAgent
            : invalid ? undefined : label;

    const knobTitle = broken ? BROKEN_NOTE
        : splits(flowNode.type) ? BRANCH_CHAIN_HELP : CHAIN_HELP;

    // Which chain run the Stop would end.
    const runNote = play?.chainRun ? ` (${play.chainRun})` : '';
    const retryTime = play?.retryAt ? retryClock(play.retryAt) : null;

    const playLabel = starting ? 'Starting the run'
        : state === 'polling' ? `Stop waiting for harness usage${runNote}`
        : state === 'queued' ? `Stop waiting for this flow node${runNote}`
        : state === 'waiting'
        ? `The agent could not take this node; ${retryTime ? `it is played again at ${retryTime}` : 'waiting to retry'}`
        : state === 'refreshing'
            ? `The usage limit was reached; ${retryTime ? `this node’s turn resumes at ${retryTime}` : 'waiting for the reset'} — stop the play${runNote}`
            : state === 'compacting' ? `This node’s chat is being shortened — stop the play${runNote}`
                : state === 'scheduled' ? `Stop waiting for the scheduled time${runNote}`
                    : state === 'stopping' ? (type === 'system-script' ? 'Cancelling the script…' : 'Finishing the node under way…')
                        : state === 'playing' ? (type === 'system-script' ? `Cancel the script${runNote}` : isStartEvent(type) ? `Stop the run${runNote}`
                            : type === 'call' ? `Stop the calling chain${runNote}`
                            : type === 'limiter' ? `Stop limiter run${runNote}` : `Stop after this node${runNote}`)
                            : type === 'ai' && flowNode.status === 'interrupted' &&
                                (flowNode.repeatable ? play?.resuming : flowNode.chat)
                                ? 'Resume this task in its conversation'
                                : 'Play this node and what follows it';

    const note = starting ? STATUS_LABELS.running
        : state === 'polling' ? 'Waiting for harness usage…'
        : state === 'queued' ? 'Waiting for the flow node…'
        : state === 'waiting' ? (retryTime ? `Played again at ${retryTime}` : 'Waiting to retry')
        : state === 'refreshing'
            ? `${STATUS_LABELS[WAITING_REFRESH]}${retryTime ? ` · back at ${retryTime}` : ''}`
            : state === 'compacting' ? 'Shortening its chat…'
                : state === 'scheduled' ? 'Waiting for the schedule…'
                    : state === 'stopping' ? (type === 'system-script' ? 'Cancelling the script…' : 'Stopping after this node…')
                        : state === 'playing' ? ''
                            : STATUS_LABELS[flowNode.status];

    const kind = symbolKindOf(flowNode.type);

    const playTestId = state === 'idle' ? 'play-flow-node' : `flow-node-card-${state}`;

    const playIcon = starting || state === 'stopping' ? <LoadingOutlined />
        : state === 'waiting' || state === 'refreshing' || state === 'queued'
            ? <ClockCircleOutlined />
            : running ? <StopOutlined />
                : <PlayCircleOutlined />;

    const control = running ? play?.onStop : contextCheck ? undefined : play?.onPlay;

    const playButton = (starting || control) && (
        <IconButton
            type="plain"
            label={playLabel}
            tooltip={starting ? true : kind === 'event' && (state === 'scheduled' && retryTime
                ? <><strong>Stop</strong> · Next trigger {retryTime}</>
                : <strong>{running ? 'Stop' : 'Play'}</strong>)}
            icon={playIcon}
            className={styles.cardPlay}
            data-testid={playTestId}
            aria-busy={starting || undefined}
            disabled={starting || state === 'stopping'}
            onClick={control}
        />
    );

    const workButton = work && (
        <IconButton
            type="plain"
            label="Work on this task"
            tooltip
            icon={<PlayCircleOutlined />}
            className={styles.cardPlay}
            data-testid="work-on-flow-node"
            onClick={work.onWork}
        />
    );

    const tagsClass = kind === 'rect' ? styles.cardTags : styles.symbolTags;

    const invalidMark = invalid ? (
        <Tooltip title={<>
            <strong>Incomplete</strong>: {configurationIssues.map(({ label, description }, index) => (
                <React.Fragment key={label}>
                    {index > 0 && ' '}<strong>{label}</strong> {description}
                </React.Fragment>
            ))}
        </>} trigger={['hover', 'focus']}>
            <span
                className={styles.cardInvalid}
                role="img"
                aria-label="Incomplete"
                aria-description={configurationIssues.map(({ label, description }) => `${label} ${description}`).join(' ')}
                tabIndex={0}
                data-testid="flow-node-card-invalid"
            >
                <ExclamationCircleOutlined aria-hidden="true" />
            </span>
        </Tooltip>
    ) : null;

    const stateLine = showStatus && note ? (
        <div
            className={`${styles.cardState} ${running || neutralReady ? '' : STATUS_TONE[flowNode.status]}`}
            data-testid="flow-node-card-state"
        >
            {!running && STATUS_GLYPH[flowNode.status]}
            {note}
        </div>
    ) : null;

    const chipsRow = chipLabel !== undefined || (showRunningIcon && isTask(type)) ? (
        <div className={styles.cardChips} data-testid="flow-node-card-settings">
            <span className={type === 'harness-usage' ? styles.usageCondition : styles.cardChip} data-testid="flow-node-card-chip">
                {showRunningIcon && (
                    <span
                        className={styles.cardChipSpin}
                        role="img"
                        aria-label="In progress"
                        data-testid="flow-node-card-running-icon"
                    >
                        <SyncOutlined spin />
                    </span>
                )}
                {chipLabel && (
                    <span className={styles.cardChipLabel} title={isManualTask(type) ? chipLabel : undefined}
                        {...{ [FLOW_NODE_AGENT_LABEL_ATTRIBUTE]: type === 'ai' ? flowNode.id : undefined }}>
                        {chipLabel}
                    </span>
                )}
            </span>
        </div>
    ) : null;

    const foot = (
        <>
            {invalidMark}
            {chipsRow}
            <TagChips labels={flowNode.tags} className={tagsClass} />
        </>
    );

    const items: MenuProps['items'] = [
        ...(menu.onStartConversation ? [{
            key: 'start-conversation',
            icon: <MessageOutlined aria-hidden="true" />,
            label: START_TASK_CONVERSATION_LABEL,
            onClick: menu.onStartConversation,
        }] : []),
        { key: 'clone', icon: <BlockOutlined />, label: 'Clone node', onClick: menu.onClone },
        ...(isTask(flowNode.type) && menu.onConvertType ? [{
            key: 'convert',
            icon: <SwapOutlined />,
            label: 'Convert',
            children: TASK_TYPES.filter(target => target !== type).map(target => ({
                key: `convert-${target}`,
                icon: TYPE_MARK[target],
                label: `${FLOW_NODE_TYPE_LABELS[target]} task`,
                onClick: () => menu.onConvertType?.(target),
            })),
        }] : []),
        ...(menu.onSerpentine ? [{ key: 'serpentine', label: ARRANGE_SERPENTINE_LABEL, onClick: menu.onSerpentine }] : []),
        ...((menu.onCreateWorkflow && (menu.creating ?? 0) > 0) ? [{
            key: 'create-workflow',
            icon: <GroupOutlined />,
            label: (menu.creating ?? 0) > 1 ? `Create workflow (${menu.creating} nodes)` : 'Create workflow (1 node)',
            onClick: menu.onCreateWorkflow,
        }] : []),
        { type: 'divider' },
        {
            key: 'copy',
            icon: <CopyOutlined />,
            label: menu.copying > 1 ? `Copy ${menu.copying} nodes` : 'Copy node',
            onClick: menu.onCopy,
        },
        {
            key: 'cut',
            icon: <ScissorOutlined />,
            label: menu.cutting > 1 ? `Cut ${menu.cutting} nodes` : 'Cut node',
            onClick: menu.onCut,
        },
        moveToBoardItem({
            targets: menu.moveTargets,
            onMove: menu.onMove,
            label: (menu.moving ?? menu.cutting) > 1 ? `Move ${menu.moving ?? menu.cutting} nodes to...` : undefined,
        }),
        { type: 'divider' },
        {
            key: 'remove',
            icon: <DeleteOutlined />,
            label: menu.removing > 1 ? `Remove ${menu.removing} nodes…` : 'Remove node…',
            onClick: menu.onRemove,
        },
    ];

    const scriptTerminal = type === 'system-script';
    const onOpenChat = sessions.length ? sessions[0].open : undefined;
    const chatLabel = scriptTerminal ? 'Open terminal' : 'Open the node’s chat';
    const chatHelp = <><strong>{chatLabel}</strong>{scriptTerminal && (
        onOpenChat ? ': View the latest terminal for this script.' : ': Available after this script runs.'
    )}</>;
    const chatMark = sessions.length > 1 ? (
        <ConversationMenu plain conversations={sessions} label="Task conversations" className={styles.cardChat} testId="flow-node-card-chat" />
    ) : (onOpenChat || scriptTerminal) && (
        <IconButton
            type="plain"
            label={chatLabel}
            tooltip={kind === 'rect' ? chatHelp : undefined}
            icon={scriptTerminal ? <CodeOutlined /> : <MessageOutlined />}
            disabled={!onOpenChat}
            className={kind === 'rect' ? styles.cardChat : styles.symbolChat}
            data-testid="flow-node-card-chat"
            onClick={onOpenChat}
        />
    );

    const knob = chain && (
        <Tooltip title={knobTitle}>
            <span
                {...chain.knobProps}
                data-link-port
                data-card-control
                className={[
                    styles.chainKnob,
                    kind === 'rect' ? '' : styles.symbolKnob,
                    next ? styles.chainKnobTied : '',
                    broken ? styles.chainKnobBroken : '',
                    chain.source ? styles.chainKnobDrawing : '',
                ].filter(Boolean).join(' ')}
                role="presentation"
                aria-hidden="true"
                data-testid="flow-node-card-chain"
                data-mode={next ? mode : undefined}
                data-compact={flowNode.onSuccess.compact ? 'true' : undefined}
                data-broken={broken ? 'true' : undefined}
            >
                {next && !usesSuccessorList(flowNode.type) && MODE_GLYPH[mode]}
            </span>
        </Tooltip>
    );

    const stateAndInteractions = (
        <div className={styles.cardStateAndInteractions} data-testid="flow-node-card-state-and-interactions">
            {stateLine ?? <span />}
            <div className={styles.cardInteractions}>
                {playButton}
                {workButton}
                {knob}
                {invalidMark}
                {chatMark}
            </div>
        </div>
    );

    const title = hasContextReference(flowNode.title)
        ? renderNodeContext(flowNode.title, context)
        : flowNode.title;
    const surface = {
        selected, onOpen, onToggleSelection: onMark, onKeyDown, menuItems: items,
        [FLOW_NODE_ID_ATTRIBUTE]: flowNode.id,
        ...dragProps,
    };

    if (type === 'note') {
        return (
            <CardSurface
                {...surface}
                className={[styles.card, styles.noteCard, cardClass].filter(Boolean).join(' ')}
                data-testid="flow-node-note-card"
                data-type={type}
            >
                <div className={styles.noteScroll} data-testid="flow-node-note-body">
                    {flowNode.note.trim()
                        ? <ConfiguredMarkdown className={styles.noteBody}>{renderNodeContext(flowNode.note, { board: boardGroup, workflow, roles })}</ConfiguredMarkdown>
                        : <span>Empty note</span>}
                </div>
            </CardSurface>
        );
    }

    if (kind !== 'rect') {
        const circle = kind === 'event';
        const actor = kind === 'actor';
        const agentRole = actor && flowNode.roleKind === 'agent';
        const defaultTitle = isStartEvent(type) || type === 'end' ? FLOW_NODE_TYPE_LABELS[type] : '';
        const symbolTitle = type === 'scheduler' ? '' : title.trim() || defaultTitle;
        const remainingPasses = type === 'limiter' ? String(readLimiter(flowNode).remainingPasses) : null;
        const kiaoReady = type === 'kiao-ready';
        const markTitle = kiaoReady ? `Kiao Ready, ${flowNode.enabled ? 'enabled' : 'disabled'}`
            : agentRole ? 'Agent role' : MARK_HELP[type];
        const markLabel = remainingPasses === null ? markTitle
            : `Limiter, ${remainingPasses} ${remainingPasses === '1' ? 'pass' : 'passes'} left`;
        // As the count gains digits, shrink it to fit inside the diamond.
        const typeMark = kiaoReady ? <KiaoReadyGlyph enabled={flowNode.enabled} />
            : agentRole ? <AntdIcon icon={CARD_ICONS.ai} style={{ fontSize: 54 }} aria-hidden="true" /> : TYPE_MARK[type];
        const symbolMark = remainingPasses === null ? typeMark : (
            <span
                className={styles.limiterPassCount}
                style={{ fontSize: limiterFontSize(remainingPasses) }}
            >
                {remainingPasses}
            </span>
        );
        const shapeClass = [
            actor ? styles.symbolRole : circle ? styles.symbolEvent : styles.symbolDiamond,
            isTerminalEvent(type) ? styles.symbolEventEnd : '',
            kiaoReady && !flowNode.enabled ? styles.symbolEventDisabled : '',
        ].filter(Boolean).join(' ');
        return (
            <CardSurface
                {...surface}
                className={[
                    styles.symbol,
                    actor || neutralReady ? '' : SYMBOL_RING[flowNode.status],
                    running ? styles.symbolPlaying : '',
                    chain?.target ? styles.symbolChainTarget : '',
                    cardClass ?? '',
                ].filter(Boolean).join(' ')}
                data-testid="flow-node-card"
                data-status={flowNode.status}
                data-shape={actor ? 'actor' : circle ? 'circle' : 'diamond'}
            >
                <div data-link-symbol={actor ? undefined : true}
                    style={{ height: kind === 'diamond' ? DIAMOND_WRAP_HEIGHT : EVENT_WRAP_HEIGHT,
                        '--event-radius': `${EVENT_DIAMETER / 2}px` } as React.CSSProperties}
                    className={kind === 'diamond' ? styles.symbolDiamondWrap : styles.symbolEventWrap}>
                    {(circle || symbolMark) && (
                        <Tooltip title={kiaoReady ? <strong>{markTitle}</strong> : type === 'harness-usage'
                            ? <><strong>{markTitle}</strong><br />Checks the selected limit on entry and every 10 minutes.</>
                            : markTitle} trigger={['hover', 'focus']} styles={{ root: { pointerEvents: 'none' } }}>
                            <div
                                className={shapeClass}
                                style={kind === 'diamond' ? { width: DIAMOND_SIDE, height: DIAMOND_SIDE } : undefined}
                                data-link-glyph
                                role="img"
                                aria-label={markLabel}
                                tabIndex={kiaoReady || type === 'harness-usage' ? 0 : undefined}
                                data-testid="flow-node-card-kind"
                                data-type={flowNode.type}
                            >
                                {kind === 'diamond' ? (
                                    <span className={styles.symbolDiamondInner}>
                                        {symbolMark}
                                    </span>
                                ) : symbolMark}
                            </div>
                        </Tooltip>
                    )}
                    {(isStartEvent(type) || isWaitingEvent(type) || type === 'limiter') && playButton && (
                        <div className={styles.symbolPlay} data-card-control={circle || undefined}>{playButton}</div>
                    )}
                    {chatMark && <Tooltip title={chatHelp} trigger={['hover', 'focus']}>{chatMark}</Tooltip>}
                    {knob}
                </div>
                <div data-link-label className={styles.symbolLabel}>
                    {symbolTitle && <div className={styles.symbolTitle}>{symbolTitle}</div>}
                    {!actor && foot}
                </div>
            </CardSurface>
        );
    }

    const valueCard = type === 'value';
    const glyph = TYPE_MARK[type];
    const kindLabel = scriptTerminal ? `${SCRIPT_TYPES[flowNode.scriptType ?? 'system'].label} Script` : MARK_HELP[type];
    return (
        <CardSurface
            {...surface}
            className={[
                styles.card,
                !valueCard && !neutralReady && showStatus && STATUS_BORDER[flowNode.status],
                !valueCard && showStatus && running && styles.cardPlaying,
                !valueCard && chain?.target && styles.cardChainTarget,
                cardClass,
            ].filter(Boolean).join(' ')}
            data-testid={valueCard ? 'flow-node-value-card' : 'flow-node-card'}
            data-status={valueCard ? undefined : flowNode.status}
            data-type={valueCard ? type : undefined}
        >
            <div className={styles.cardTitle}>
                {glyph && (
                    <Tooltip title={<strong>{type === 'human' ? 'Human task' : kindLabel}</strong>} trigger={['hover', 'focus']}>
                        <span
                            className={styles.cardKind}
                            role="img"
                            aria-label={kindLabel}
                            tabIndex={0}
                            data-testid="flow-node-card-kind"
                            data-type={type}
                        >
                            {glyph}
                        </span>
                    </Tooltip>
                )}
                {flowNode.title ? title : 'Untitled'}
            </div>
            {!valueCard && (
                <>
                    {chipsRow}
                    {stateAndInteractions}
                    <TagChips labels={flowNode.tags} className={tagsClass} />
                </>
            )}
        </CardSurface>
    );
};
