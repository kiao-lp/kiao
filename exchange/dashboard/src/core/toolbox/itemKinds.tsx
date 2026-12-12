import React from 'react';
import { ApiOutlined, AppstoreOutlined, ToolOutlined } from '@ant-design/icons';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import styles from './Toolbox.module.css';

/** Item kinds in the Configuration panel list. */
export type ToolboxItemKind = 'runtime' | 'mcp' | 'plugin';

/** Unfiltered order: machine items, then store items. */
export const ITEM_KINDS: ToolboxItemKind[] = ['runtime', 'mcp', 'plugin'];

interface KindMeta {
    /** Label for screen readers and the filter chip. */
    label: string;
    icon: React.ReactNode;
    /** Tooltip text on the kind icon. */
    hint: string;
}

export const KIND_META: Record<ToolboxItemKind, KindMeta> = {
    runtime: {
        label: 'Runtime',
        icon: <ToolOutlined />,
        hint: 'Software that a turn or the service can run on this machine.',
    },
    mcp: {
        label: 'MCP server',
        icon: <ApiOutlined />,
        hint: 'Provides tools to agent turns that use this server.',
    },
    plugin: {
        label: 'Plugin',
        icon: <AppstoreOutlined />,
        hint: 'Opens supported file types. Disabling the plugin opens them as code or text.',
    },
};

/** Kind icon with tooltip. */
export const KindIcon: React.FC<{ kind: ToolboxItemKind }> = ({ kind }) => {
    const { label, hint, icon } = KIND_META[kind];
    return (
        <Tooltip title={<><strong>{label}</strong>: {hint}</>} trigger={['hover', 'focus']}>
            <span className={styles.rowIcon} aria-label={label} role="img" tabIndex={0}>
                {icon}
            </span>
        </Tooltip>
    );
};
