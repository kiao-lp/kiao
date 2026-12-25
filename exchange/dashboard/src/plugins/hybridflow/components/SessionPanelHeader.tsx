import type { ReactNode } from 'react';
import { Switch } from 'antd';
import { CentralPanelControls, Tooltip } from '@kiao-dashboard-core';
import styles from './SessionPanel.module.css';

export function SessionPanelHeader({ title, children }: { title: string; children: ReactNode }) {
    return <CentralPanelControls caption={title}><div className={styles.actions} role="toolbar" aria-label={title}>
        {children}
    </div></CentralPanelControls>;
}

export function SessionBoardFilter({ label, tooltip, checked, onChange }: {
    label: string; tooltip: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
    return <Tooltip title={<><strong>Board filter</strong>: {tooltip}.</>} trigger={['hover', 'focus']}>
        <Switch size="small" aria-label={label} checked={checked} onChange={onChange} />
    </Tooltip>;
}
