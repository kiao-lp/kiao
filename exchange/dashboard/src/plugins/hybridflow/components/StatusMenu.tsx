import React from 'react';
import { Dropdown } from 'antd';
import { IconButton } from '@kiao-dashboard-core';
import { STATUS_LABELS, type FlowNodeStatus } from '../flowNodeStatus';
import { StatusGlyph } from '../flowNodeStatusGlyph';
import styles from '../Hybridflow.module.css';

const ALL_STATUSES = Object.keys(STATUS_LABELS) as FlowNodeStatus[];

export const StatusMenu: React.FC<{
    status: FlowNodeStatus;
    label: string;
    help?: string;
    testId: string;
    statuses?: readonly FlowNodeStatus[];
    onChange: (next: FlowNodeStatus) => void;
}> = ({ status, label, help, testId, statuses = ALL_STATUSES, onChange }) => (
    <Dropdown
        trigger={['click']}
        autoFocus
        placement="bottomRight"
        menu={{
            items: statuses.map(value => ({
                key: value,
                icon: <StatusGlyph status={value} />,
                label: <span className={styles.statusTone} data-status={value}>{STATUS_LABELS[value]}</span>,
            })),
            selectable: true,
            selectedKeys: [status],
            onClick: ({ key }) => onChange(key as FlowNodeStatus),
        }}
    >
        <IconButton
            label={label}
            tooltip={<><strong>{label}</strong>: {STATUS_LABELS[status]}{help && <>. {help}</>}</>}
            icon={<StatusGlyph status={status} />}
            aria-haspopup="menu"
            data-testid={testId}
            data-status={status}
        />
    </Dropdown>
);
