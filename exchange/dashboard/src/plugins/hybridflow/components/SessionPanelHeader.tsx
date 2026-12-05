import type { ReactNode } from 'react';
import { Switch } from 'antd';
import { Tooltip } from '@kiao-dashboard-core';
import styles from './SessionPanel.module.css';

export function SessionPanelHeader({ title, children }: { title: string; children: ReactNode }) {
    return <div className={styles.header} role="toolbar" aria-label={title}>
        <span className={styles.caption}>{title}</span>
        <div className={styles.actions}>{children}</div>
    </div>;
}

export function SessionBoardFilter({ label, tooltip, checked, onChange }: {
    label: string; tooltip: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
    return <Tooltip title={tooltip}>
        <label className={styles.filter}>
            <Switch size="small" aria-label={label} checked={checked} onChange={onChange} />
            Board filter
        </label>
    </Tooltip>;
}
