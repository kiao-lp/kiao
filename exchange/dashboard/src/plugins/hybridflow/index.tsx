import React from 'react';
import { ConfigProvider } from 'antd';
import styles from './Hybridflow.module.css';
import {
    AppstoreOutlined, CloudServerOutlined, CodeOutlined, GroupOutlined, NodeIndexOutlined, ProjectOutlined,
    RobotOutlined, SettingOutlined, TeamOutlined,
} from '@ant-design/icons';
import {
    DashboardPlugin, HARNESS_USAGE_CAPABILITY, type HarnessUsageContribution,
    PROFILE_TERMINAL_CAPABILITY, type ProfileTerminalContribution, lazyComponent, stackPanelItem,
} from '@kiao-dashboard-core';
import { AgentsProvider, ResourceClientProvider } from './agentic-resources';
import { RunnersProvider } from './Runners-ctx';
import { FlowNodeEditingProvider } from './FlowNodeEditing-ctx';
import { HybridflowProvider, useHybridflow } from './Hybridflow-ctx';
import { BoardControlsProvider } from './BoardControls-ctx';
import { BoardsCatalogProvider } from './BoardsCatalog-ctx';
import { BoardFilterStrip } from './components/BoardFilter';
import { BOARDS_PREFIX } from './boardRoute';
import { BoardRoute } from './components/BoardRoute';
import { HybridflowClientProvider } from './service';
import { ChatSocketProvider } from './conversations/ChatSocket-ctx';
import { ChatShowProvider } from './conversations/ChatShow-ctx';
import { ChatDraftsProvider } from './conversations/ChatDrafts-ctx';
import { ChatUsageProvider } from './conversations/ChatUsage-ctx';
import { ChatChainRunsProvider } from './conversations/ChatChainRuns-ctx';
import { CONVERSATIONS_TAB_ID } from './conversations/constants';
import {
    AGENTIC_RESOURCES_DOCUMENTATION, AGENTIC_RESOURCES_PANEL_ID, BOARD_TAB_ID, BOARDS_TAB_ID, FLOW_NODE_TAB_ID, HYBRIDFLOW_TAB_ID, RUNNERS_TAB_ID,
    BOARD_SETTINGS_TAB_ID, WORKFLOW_TAB_ID, TERMINAL_TAB_ID,
} from './constants';

import { TerminalSessionsProvider } from './terminals/TerminalSessions';
import { ProfileTerminalAction } from './terminals/ProfileTerminalAction';

const TerminalPanel = lazyComponent(() => import('./terminals/TerminalPanel'));
const AgenticResourcesPanel = lazyComponent(() => import('./agentic-resources/components/AgenticResourcesPanel'));
const RunnersPanel = lazyComponent(() => import('./components/RunnersPanel').then(m => ({ default: m.RunnersPanel })));
const BoardPanel = lazyComponent(() => import('./components/BoardPanel').then(m => ({ default: m.BoardPanel })));
const BoardsPanel = lazyComponent(() => import('./components/BoardsPanel').then(m => ({ default: m.BoardsPanel })));
const FlowNodePanel = lazyComponent(() => import('./components/FlowNodePanel').then(m => ({ default: m.FlowNodePanel })));
const HybridflowPanel = lazyComponent(() => import('./components/HybridflowPanel').then(m => ({ default: m.HybridflowPanel })));
const BoardSettingsPanel = lazyComponent(() => import('./components/BoardSettingsPanel').then(m => ({ default: m.BoardSettingsPanel })));
const WorkflowPanel = lazyComponent(() => import('./components/WorkflowPanel').then(m => ({ default: m.WorkflowPanel })));
const ChatPromptContent = lazyComponent(() => import('./conversations/ChatPrompt').then(m => ({ default: m.ChatPromptContent })));
const ChatUsageTab = lazyComponent(() => import('./conversations/ChatUsageTab').then(m => ({ default: m.ChatUsageTab })));

const BoardConversationControls = lazyComponent(() => import('./components/BoardConversationControls')
    .then(m => ({ default: m.BoardConversationControls })));
const BoardControls: React.FC = () => {
    const { handle, board } = useHybridflow();
    return handle ? <>
        <BoardFilterStrip />
        {board && <BoardConversationControls key={board.id} board={board} />}
    </> : null;
};
const panelTooltip = { classNames: { root: styles.panelHelp } };

export const plugin: DashboardPlugin = {
    id: 'hybridflow',
    capabilities: {
        [PROFILE_TERMINAL_CAPABILITY]: ProfileTerminalAction satisfies ProfileTerminalContribution,
        [HARNESS_USAGE_CAPABILITY]: {
            Sections: ChatUsageTab,
            documentation: [{ label: 'Refresh usage and sign in', page: 'hybridflow/conversations.md#usage-and-sign-in' }],
        } satisfies HarnessUsageContribution,
    },

    appRoutes: [{
        prefix: BOARDS_PREFIX,
        panel: BOARD_TAB_ID,
        render: () => <BoardRoute />,
    }],
    providers: [
        HybridflowClientProvider, ResourceClientProvider, AgentsProvider, RunnersProvider,
        HybridflowProvider, FlowNodeEditingProvider, BoardsCatalogProvider,
        ChatSocketProvider, ChatShowProvider, BoardControlsProvider, ChatDraftsProvider, ChatUsageProvider, ChatChainRunsProvider, TerminalSessionsProvider,
    ],
    toolBars: [{
        id: BOARD_TAB_ID,
        title: 'Board',
        icon: <AppstoreOutlined />,
        defaultBar: 'center',
        flush: true,
        render: () => <BoardPanel />,
        additionalPanels: <BoardControls />,
        documentation: [
            { label: 'Boards, tasks and workflows', page: 'hybridflow/README.md' },
            { label: 'Arrange cards on the canvas', page: 'hybridflow/board.md#the-gestures' },
            { label: 'Filter cards by tag', page: 'hybridflow/tags.md#the-filter-above-the-board' },
        ],
    }, {
        id: FLOW_NODE_TAB_ID,
        title: 'Flow node',
        icon: <ProjectOutlined />,
        render: () => <FlowNodePanel />,
        documentation: [
            { label: 'Edit a flow node', page: 'hybridflow/editing-cards.md#editing' },
            { label: 'Settings and agent choices', page: 'hybridflow/settings.md' },
            { label: 'Write and run scripts', page: 'hybridflow/flow-node-types.md#script' },
            { label: 'Choose a flow node type', page: 'hybridflow/flow-node-types.md' },
            { label: 'Run a task or a chain', page: 'hybridflow/playing-flow-nodes.md' },
        ],
    }, {
        id: BOARD_SETTINGS_TAB_ID,
        title: 'Board settings',
        icon: <SettingOutlined />,
        defaultBar: 'right',
        render: () => <ConfigProvider tooltip={panelTooltip}><BoardSettingsPanel /></ConfigProvider>,
        documentation: [
            { label: 'Board settings', page: 'hybridflow/board.md' },
            { label: 'Shared values, folders and files', page: 'hybridflow/workflows.md#values-folders-and-files' },
        ],
    }, {
        id: WORKFLOW_TAB_ID,
        title: 'Workflow',
        icon: <GroupOutlined />,
        render: () => <ConfigProvider tooltip={panelTooltip}><WorkflowPanel /></ConfigProvider>,
        documentation: [
            { label: 'Group cards and share values', page: 'hybridflow/workflows.md' },
            { label: 'Copy and paste a workflow', page: 'hybridflow/clipboard-and-archive.md#copy-and-paste-a-workflow' },
        ],
    }, {
        id: HYBRIDFLOW_TAB_ID,
        title: 'Chain runs',
        icon: <NodeIndexOutlined />,
        isEnabled: config => config.chatEnabled,
        flush: true,
        render: () => <HybridflowPanel />,
        documentation: [{ label: 'Inspect chain runs', page: 'hybridflow/playing-flow-nodes.md#the-chain-runs-panel' }],
    }, {
        id: BOARDS_TAB_ID,
        title: 'Boards',
        icon: <AppstoreOutlined />,
        defaultBar: 'left',
        render: () => <BoardsPanel />,
        documentation: [
            { label: 'Open or create a board', page: 'hybridflow/README.md#open-a-board' },
            { label: 'Copy and paste a board', page: 'hybridflow/clipboard-and-archive.md#copy-and-paste-a-board' },
        ],
    }, {
        id: CONVERSATIONS_TAB_ID,
        title: 'Conversations',
        icon: <RobotOutlined />,
        isEnabled: config => config.chatEnabled,
        render: () => <ConfigProvider tooltip={panelTooltip}><ChatPromptContent /></ConfigProvider>,
        documentation: [
            { label: 'Start, pin and fork a conversation', page: 'hybridflow/conversations.md#starting-pinning-and-forking' },
            { label: 'Filter conversations by board', page: 'hybridflow/conversations.md#board-filter' },
            { label: 'Read and steer a turn', page: 'hybridflow/conversations.md#read-and-steer-a-turn' },
        ],
    }, {
        id: TERMINAL_TAB_ID,
        title: 'Terminal',
        icon: <CodeOutlined />,
        defaultBar: 'right',
        isEnabled: config => config.chatEnabled,
        render: () => <ConfigProvider tooltip={panelTooltip}><TerminalPanel /></ConfigProvider>,
        documentation: [{ label: 'Use terminals and logs', page: 'hybridflow/flow-node-types.md#script' }],
    }],
    toolsMenuItems: [
        stackPanelItem({
            id: AGENTIC_RESOURCES_PANEL_ID,
            title: 'Agentic resources',
            icon: <TeamOutlined />,
            content: <AgenticResourcesPanel />,
            documentation: AGENTIC_RESOURCES_DOCUMENTATION,
        }),
        stackPanelItem({
            id: RUNNERS_TAB_ID,
            title: 'Runners',
            icon: <CloudServerOutlined />,
            content: <RunnersPanel />,
            documentation: [{ label: 'Inspect runners', page: 'hybridflow/agents.md#runners' }],
        }),
    ],
};
