import React from 'react';
import type { MenuProps } from 'antd';
import { CommentOutlined, InboxOutlined, MessageOutlined } from '@ant-design/icons';
import { ContextMenu, IconButton } from '@kiao-dashboard-core';
import styles from '../Hybridflow.module.css';

export interface ConversationMenuLink {
    id: string;
    title: string;
    archived?: boolean;
    open: () => void;
}

export const ConversationMenu = ({ conversations, label, plain, className, testId }: {
    conversations: ConversationMenuLink[];
    label: string;
    plain?: boolean;
    className?: string;
    testId?: string;
}) => {
    const [open, setOpen] = React.useState(false);
    const items: MenuProps['items'] = conversations.map(conversation => ({
        key: conversation.id,
        icon: conversation.archived ? <InboxOutlined aria-hidden="true" /> : <MessageOutlined aria-hidden="true" />,
        label: <span className={styles.conversationMenuTitle}>
            {conversation.title}{conversation.archived && ' (Archived)'}
        </span>,
        onClick: conversation.open,
    }));
    return (
        <ContextMenu items={items} trigger="click" autoFocus placement="bottomRight" onOpenChange={setOpen}>
            <IconButton
                type={plain ? 'plain' : 'text'}
                label={label}
                tooltip
                icon={<CommentOutlined aria-hidden="true" style={{ fontSize: 16 }} />}
                aria-haspopup="menu"
                aria-expanded={open}
                className={className}
                data-testid={testId}
            />
        </ContextMenu>
    );
};
