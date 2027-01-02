import type React from 'react';
import type { FlowNodeType } from './flowNodeType';
import type { FlowNodeStatus } from './flowNodeStatus';
import CheckCircle from '@ant-design/icons-svg/es/asn/CheckCircleOutlined';
import ClockCircle from '@ant-design/icons-svg/es/asn/ClockCircleOutlined';
import Edit from '@ant-design/icons-svg/es/asn/EditOutlined';
import ExclamationCircle from '@ant-design/icons-svg/es/asn/ExclamationCircleOutlined';
import MinusCircle from '@ant-design/icons-svg/es/asn/MinusCircleOutlined';
import PauseCircle from '@ant-design/icons-svg/es/asn/PauseCircleOutlined';
import PlayCircle from '@ant-design/icons-svg/es/asn/PlayCircleOutlined';
import Sync from '@ant-design/icons-svg/es/asn/SyncOutlined';
import type { IconDefinition } from '@ant-design/icons-svg/es/types';
import Robot from '@ant-design/icons-svg/es/asn/RobotOutlined';
import User from '@ant-design/icons-svg/es/asn/UserOutlined';
import Call from '@ant-design/icons-svg/es/asn/ExportOutlined';
import Code from '@ant-design/icons-svg/es/asn/CodeOutlined';
import Database from '@ant-design/icons-svg/es/asn/DatabaseOutlined';
import Start from '@ant-design/icons-svg/es/asn/CaretRightOutlined';
import Shutdown from '@ant-design/icons-svg/es/asn/PoweroffOutlined';
import Scheduler from '@ant-design/icons-svg/es/asn/FieldTimeOutlined';
import Usage from '@ant-design/icons-svg/es/asn/DashboardOutlined';

export const CARD_ICONS = {
    ai: Robot, human: User, call: Call, 'system-script': Code, value: Database,
    start: Start, shutdown: Shutdown, scheduler: Scheduler, 'harness-usage': Usage,
} satisfies Partial<Record<FlowNodeType, IconDefinition>>;

export const STATUS_ICONS: Record<FlowNodeStatus, IconDefinition> = {
    draft: Edit,
    ready: PlayCircle,
    todo: ClockCircle,
    blocked: MinusCircle,
    running: Sync,
    'waiting-refresh': ClockCircle,
    interrupted: PauseCircle,
    done: CheckCircle,
    error: ExclamationCircle,
};

export const BranchGlyph: React.FC<{
    size?: number;
    cross?: boolean;
    className?: string;
    style?: React.CSSProperties;
}> = ({ size = 13, cross, className, style }) => (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
        <path d={cross ? 'M 2 2 L 10 10 M 2 10 L 10 2' : 'M 6 1 V 11 M 1 6 H 11'} stroke="currentColor" strokeWidth="1.8" />
    </svg>
);

export const RoleGlyph: React.FC<{ size?: number }> = ({ size = 18 }) => (
    <svg width={size} height={size} viewBox="0 0 40 52" aria-hidden="true"
        fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
        <circle cx="20" cy="8" r="6" />
        <path d="M 20 14 V 34 M 6 22 H 34 M 9 49 L 20 34 L 31 49" />
    </svg>
);

export const KiaoReadyGlyph: React.FC<{ enabled?: boolean; size?: number }> = ({ enabled, size = 32 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
        fill={enabled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M14 2 4 14h7l-1 8 10-12h-7z" />
        {!enabled && <path d="M3 3l18 18" strokeLinecap="round" />}
    </svg>
);

export const limiterFontSize = (digits: string) => Math.min(28, 60 / (1 + digits.length * 0.6));
