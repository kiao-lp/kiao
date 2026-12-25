import React from 'react';
import classNames from 'classnames';
import {
    CheckCircleOutlined, ClockCircleOutlined, EditOutlined, ExclamationCircleOutlined,
    MinusCircleOutlined, PauseCircleOutlined, PlayCircleOutlined, SyncOutlined,
} from '@ant-design/icons';
import type { FlowNodeStatus } from './flowNodeStatus';
import styles from './Hybridflow.module.css';

export const STATUS_GLYPH: Record<FlowNodeStatus, React.ReactNode> = {
    draft: <EditOutlined />,
    ready: <PlayCircleOutlined />,
    todo: <ClockCircleOutlined />,
    blocked: <MinusCircleOutlined />,
    running: <SyncOutlined />,
    'waiting-refresh': <ClockCircleOutlined />,
    interrupted: <PauseCircleOutlined />,
    done: <CheckCircleOutlined />,
    error: <ExclamationCircleOutlined />,
};

export const StatusGlyph: React.FC<{ status: FlowNodeStatus; title?: string; className?: string }> = ({ status, title, className }) => (
    <span className={classNames(styles.statusTone, className)} data-status={status} title={title} aria-hidden="true">
        {STATUS_GLYPH[status]}
    </span>
);
