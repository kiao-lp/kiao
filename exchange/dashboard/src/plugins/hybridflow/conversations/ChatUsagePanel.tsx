
import React, { useEffect, useState } from 'react';
import { Progress } from 'antd';
import type { HarnessUsageWindow } from 'kiao-worker';
import { usageWindowLabel } from '../flowNodeHarnessUsage';
import { formatLocalDateTime } from '@kiao-dashboard-kit/date-time';
import type { ChatUsageState } from './ChatUsage-ctx';

// Usage at or above this percent uses the warning state.
const HIGH_PERCENT = 90;

const LOADING_TEXT = 'Loading usage…';
const NOT_READ_TEXT = 'Refresh to load usage';

const windowLabel = (minutes: number): string => {
    if (!minutes || minutes <= 0) return 'Limit';
    return `Limit ${usageWindowLabel(minutes, true)}`;
};

const windowKey = (window: HarnessUsageWindow, index: number) => `${window.windowMinutes}-${index}`;

const elapsedPercent = (window: HarnessUsageWindow, now: number): number | null => {
    const duration = window.windowMinutes * 60_000;
    const reset = window.resetAtEpochSeconds * 1000;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(reset) || reset <= 0) return null;
    return Math.max(0, Math.min(100, (now - (reset - duration)) / duration * 100));
};

const UsageBar: React.FC<{ window: HarnessUsageWindow; now: number }> = ({ window, now }) => {
    const status = window.percentUsed >= HIGH_PERCENT ? 'exception' : 'normal';
    const label = windowLabel(window.windowMinutes);
    const timePercent = elapsedPercent(window, now);
    return (
        <div className="usage-row">
            <div className="chat-usage-row-main">
                <span className="chat-usage-label">{label}</span>
                <Progress
                    className="usage-progress"
                    classNames={{ rail: timePercent === null ? undefined : 'chat-usage-time-rail' }}
                    styles={{ rail: timePercent === null ? undefined : {
                        overflow: 'visible', // The time marker extends beyond the rail.
                        '--chat-usage-time-position': `${timePercent}%`,
                    } as React.CSSProperties }}
                    aria-label={timePercent === null ? label
                        : `${label}, ${Math.round(timePercent)}% of the period elapsed`}
                    percent={window.percentUsed}
                    status={status}
                    railColor="var(--chat-usage-rail)"
                    strokeColor={status === 'exception' ? 'var(--chat-usage-limit-fill)' : 'var(--chat-usage-fill)'}
                    size="small"
                />
            </div>
            <div className="usage-caption">
                {window.resetAtEpochSeconds > 0
                    ? `reset ${formatLocalDateTime(window.resetAtEpochSeconds * 1000)}`
                    : 'Reset time unavailable'}
            </div>
        </div>
    );
};

export const ChatUsagePanel: React.FC<ChatUsageState> = ({ usage, loading, error }) => {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!usage?.windows.length) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(timer);
    }, [usage]);

    const windows = usage?.windows ?? [];
    const status = loading ? LOADING_TEXT : usage
        ? 'The provider returned no usage figures for this account. Check usage with the provider.'
        : NOT_READ_TEXT;
    return (
        <div className={`usage-panel${windows.length ? '' : ' usage-panel--muted'}`}>
            {windows.map((window, index) => (
                <UsageBar key={windowKey(window, index)} window={window} now={now} />
            ))}
            {error ? (
                <div className="chat-usage-problem" role="status">
                    <span>{windows.length ? 'Could not refresh usage. Showing the previous reading. ' : 'Usage unavailable. '}{error.message}</span>
                    {error.requestId && <span className="usage-caption">Request ID <code>{error.requestId}</code></span>}
                </div>
            ) : !windows.length && <span role="status">{status}</span>}
        </div>
    );
};
