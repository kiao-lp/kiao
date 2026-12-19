import React from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { AsyncList, ChatSignIn, HarnessConfigurationButton, IconButton, TOOLBOX_PANEL_TITLE } from '@kiao-dashboard-core';
import type { HarnessLoginOffer } from 'kiao-worker';
import { useHarnessOptions } from '../useHarnessOptions';
import { useChatUsage } from './ChatUsage-ctx';
import { ChatUsagePanel } from './ChatUsagePanel';
import './ChatPrompt.css';

const ChatUsageSection: React.FC<{ harness: string; label: string; login?: HarnessLoginOffer }> = ({
    harness, label, login,
}) => {
    const { usage, loading, error, refresh } = useChatUsage(harness);
    const methods = login?.methods ?? [];
    const signIn = methods.includes('device') || methods.includes('api-key') ? login : undefined;
    return (
        <section className="usage-section" aria-label={label}>
            <div className="usage-section-head">
                <span className="usage-section-title">{label}</span>
                <span className="chat-usage-section-actions">
                    {signIn && <ChatSignIn compact harness={harness} label={label} login={signIn} />}
                    <IconButton
                        label={`Refresh usage for ${label}`}
                        tooltip
                        icon={<ReloadOutlined aria-hidden />}
                        onClick={() => void refresh()}
                        loading={loading} aria-busy={loading}
                    />
                    <HarnessConfigurationButton harness={harness} />
                </span>
            </div>
            <ChatUsagePanel usage={usage} loading={loading} error={error} />
        </section>
    );
};

export const ChatUsageTab: React.FC = () => {
    const { harnesses, loading } = useHarnessOptions();

    return (
        <div className="chat-usage-tab">
            <AsyncList loading={loading && !harnesses.length}
                empty={!harnesses.length && `No harness is enabled and available. Enable or install a harness in ${TOOLBOX_PANEL_TITLE} to see its usage.`}>
                {harnesses.map(entry => (
                    <ChatUsageSection
                        key={entry.value}
                        harness={entry.value}
                        label={entry.label || entry.value}
                        login={entry.login}
                    />
                ))}
            </AsyncList>
        </div>
    );
};
