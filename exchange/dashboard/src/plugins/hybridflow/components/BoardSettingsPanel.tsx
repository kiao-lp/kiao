import React, { useRef, useState } from 'react';
import { Button, Checkbox, Dropdown, Tabs } from 'antd';
import Icon, { CheckCircleOutlined, EditOutlined, RobotOutlined } from '@ant-design/icons';
import { CentralPanelControls, IconButton, Tooltip, useDashboardConfig } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { BOARD_LINK_STYLES, DEFAULT_LINK_STYLE, type BoardLinkStyle } from '@kiao-dashboard-kit/board-drawing';
import { readStatus } from '../flowNodeStatus';
import { StatusMenu } from './StatusMenu';
import type { BoardSummary } from '../service';
import type { BoardDisplay } from '../service/types';
import { BoardRenameDialog } from './BoardRenameDialog';
import { AISettingsEditor } from './FlowNodeMetaEditor';
import { LinkedConversations } from './LinkedConversations';
import { withSettings } from '../flowNodeSettings';
import { ContextGroupPanel } from './ContextGroupPanel';
import styles from '../Hybridflow.module.css';

const linkPaths: Record<BoardLinkStyle, string> = {
    curves: 'M2 13 C10 13 6 3 14 3',
    lanes: 'M2 13 H6 Q8 13 8 11 V5 Q8 3 10 3 H14',
    straight: 'M2 13 L14 3',
};

function LinkGlyph({ route, className }: { route: BoardLinkStyle; className?: string }) {
    return <svg aria-hidden="true" className={className} width="1em" height="1em" viewBox="0 0 16 16" fill="none">
        <path d={linkPaths[route]} stroke="currentColor" strokeWidth="1.6" />
        <circle cx="2" cy="13" r="1.5" fill="currentColor" /><circle cx="14" cy="3" r="1.5" fill="currentColor" />
    </svg>;
}

const SchemaLinkGlyph = () => (
    <Icon aria-hidden="true" viewBox="0 0 16 16">
        <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4.5" y="1" width="6" height="3.5" rx="0.7" />
            <path d="M7.5 6.8V12" strokeDasharray="0.2 2.4" />
            <path d="M1 12H15M12 9L15 12L12 15" />
        </g>
        <circle cx="7.5" cy="12" r="1.6" fill="currentColor" />
    </Icon>
);

const DisplayCheckbox = ({ board, field, label, icon, help }: {
    board: BoardSummary;
    field: keyof BoardDisplay;
    label: string;
    icon: React.ReactNode;
    help?: React.ReactNode;
}) => {
    const { editBoardSettings } = useHybridflow();
    const [saving, setSaving] = useState(false);
    return (
        <Tooltip title={<><strong>{label}</strong>{help && <>: {help}</>}</>} trigger={['hover', 'focus']}>
            <span aria-busy={saving}>
                <Checkbox aria-label={label} checked={board[field] !== false} disabled={saving} onChange={event => {
                    setSaving(true);
                    void editBoardSettings({ [field]: event.target.checked }).finally(() => setSaving(false));
                }}>
                    {icon}
                </Checkbox>
            </span>
        </Tooltip>
    );
};

const BoardOptions = ({ board, chatEnabled }: { board: BoardSummary; chatEnabled: boolean }) => {
    const { editBoardSettings } = useHybridflow();
    const [saving, setSaving] = useState(false);
    const defaults = board.aiDefaults ?? {};
    return <div className="kiao-form-stack">
        <div role="group" aria-label="Cards and links" className="kiao-form-stack">
            <strong className="kiao-control-text">Cards and links</strong>
            <div className="kiao-form-row">
                <DisplayCheckbox board={board} field="showStatuses" label="Show statuses" icon={<CheckCircleOutlined aria-hidden="true" />} />
                <DisplayCheckbox board={board} field="showAgents" label="Show agents" icon={<RobotOutlined aria-hidden="true" />} />
                <DisplayCheckbox board={board} field="showSchemaLinks" label="Show output schema links"
                    icon={<SchemaLinkGlyph />}
                    help={<>Draw dotted lines from <strong>JSON Schema cards</strong> to the arrows carrying their values.</>} />
            </div>
        </div>
        {chatEnabled && <>
            <div role="group" aria-label="Defaults for new AI tasks and board conversations" aria-busy={saving}
                className="kiao-form-stack">
                <strong className="kiao-control-text">Defaults for AI tasks and conversations</strong>
                <AISettingsEditor settings={defaults} optional readOnly={saving} onChange={changes => {
                    setSaving(true);
                    void editBoardSettings({ aiDefaults: withSettings(defaults, changes) }).finally(() => setSaving(false));
                }} />
            </div>
            <LinkedConversations handle={board.id} board={board} />
        </>}
    </div>;
};

export const BoardSettingsPanel: React.FC = () => {
    const { board, editGroup, editBoardSettings } = useHybridflow();
    const { reload } = useBoardsCatalog();
    const { chatEnabled } = useDashboardConfig();
    const [renaming, setRenaming] = useState<BoardSummary | null>(null);
    const renameButton = useRef<HTMLButtonElement>(null);
    const closeRename = () => {
        setRenaming(null);
        requestAnimationFrame(() => renameButton.current?.focus());
    };
    if (!board) return <><CentralPanelControls caption="Board settings" /><div className={styles.panelHint}>Open a board to edit its settings.</div></>;
    const linkStyle = board.linkStyle ?? DEFAULT_LINK_STYLE;
    const nameField = renaming?.id === board.id
        ? <BoardRenameDialog inline board={renaming} onClose={closeRename} />
        : <Tooltip title={<><strong>Rename board</strong>: {board.name}</>} trigger={['hover', 'focus']}>
            <Button ref={renameButton} size="small" className={`${styles.boardName} kiao-form-control`} icon={<EditOutlined />}
                aria-label="Rename board" onClick={() => setRenaming(board)}>
                <span>{board.name}</span>
            </Button>
        </Tooltip>;
    const spec = <ContextGroupPanel label="Board" group={board} nameField={nameField} folder={board.boardFolder}
        save={edit => editGroup(null, edit)} testId="board-settings-panel" />;
    return (
        <React.Fragment key={board.id}>
            <CentralPanelControls caption="Board settings"><div className={styles.contextGroupControls} role="toolbar" aria-label="Board settings">
                <StatusMenu status={readStatus(board.status)} label="Board status" testId="board-status" onChange={async status => {
                    if (await editBoardSettings({ status })) reload();
                }} />
                <Dropdown trigger={['click']} placement="bottomRight" autoFocus menu={{
                    selectable: true, selectedKeys: [linkStyle],
                    items: (Object.keys(BOARD_LINK_STYLES) as BoardLinkStyle[]).map(value => ({
                        key: value, label: BOARD_LINK_STYLES[value], icon: <LinkGlyph route={value} />,
                        role: 'menuitemradio', 'aria-checked': value === linkStyle,
                        onClick: () => void editBoardSettings({ linkStyle: value }),
                    })),
                }}>
                    <IconButton label="Link style" aria-haspopup="menu" aria-description={BOARD_LINK_STYLES[linkStyle]}
                        tooltip={<><strong>Link style</strong>: {BOARD_LINK_STYLES[linkStyle]}</>}
                        icon={<LinkGlyph route={linkStyle} />} />
                </Dropdown>
            </div></CentralPanelControls>
            <div className={`${styles.panel} kiao-compact-form`}>
                <Tabs className={styles.nodeViews} size="small" items={[
                    { key: 'spec', label: 'Spec', children: spec },
                    { key: 'options', label: 'Options', children: <BoardOptions board={board} chatEnabled={chatEnabled} /> },
                ]} />
            </div>
        </React.Fragment>
    );
};
