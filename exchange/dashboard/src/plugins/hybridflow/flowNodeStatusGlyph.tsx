import React from 'react';
import classNames from 'classnames';
import AntdIcon from '@ant-design/icons/es/components/AntdIcon';
import { STATUS_ICONS } from '@kiao-dashboard-kit/board-drawing';
import type { FlowNodeStatus } from './flowNodeStatus';
import styles from './Hybridflow.module.css';

export const STATUS_GLYPH = Object.fromEntries(
    Object.entries(STATUS_ICONS).map(([status, icon]) => [status, <AntdIcon icon={icon} />]),
) as Record<FlowNodeStatus, React.ReactNode>;

export const StatusGlyph: React.FC<{ status: FlowNodeStatus; title?: string; className?: string }> = ({ status, title, className }) => (
    <span className={classNames(styles.statusTone, className)} data-status={status} title={title} aria-hidden="true">
        {STATUS_GLYPH[status]}
    </span>
);
