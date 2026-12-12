import type { ReactNode } from 'react';
import { Tooltip } from '@kiao-dashboard-core';
import styles from './PackageEditor.module.css';

interface Props {
    icon: ReactNode;
    label: string;
    title: string;
    children: ReactNode;
}

export function PackageStatus({ icon, label, title, children }: Props) {
    return <Tooltip title={<><strong>{title}</strong>: {children}</>} trigger={['hover', 'focus']}>
        <span className={`${styles.meta} ${styles.status}`} role="status" tabIndex={0}>{icon}{label}</span>
    </Tooltip>;
}
