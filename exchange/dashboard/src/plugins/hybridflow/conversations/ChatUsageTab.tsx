import React, { useCallback } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { AsyncList, ChatSignIn, HarnessConfigurationButton, IconButton, TOOLBOX_PANEL_TITLE } from '@kiao-dashboard-core';
import type { HarnessLoginOffer } from 'kiao-worker';
import { useHarnessOptions } from '../useHarnessOptions';
import { useChatUsage } from './ChatUsage-ctx';
import { ChatUsagePanel } from './ChatUsagePanel';
import './ChatPrompt.css';

const ChatUsageSection: React.FC<{ harness: string; label: string; login?: HarnessLoginOffer; supportsUsage?: boolean }> = ({
    harness, label, login, supportsUsage = true,
}) => {
    const { usage, loading, error, refresh } = useChatUsage(harness);
    const signIn = login?.methods.some(method => method === 'code' || method === 'device' || method === 'api-key') ? login : undefined;
    const signedIn = useCallback(() => {
        if (supportsUsage) void refresh(true);
    }, [refresh, supportsUsage]);
    return (
        <section className="usage-section" aria-label={label}>
            <div className="usage-section-head">
                <span className="usage-section-title">{label}</span>
                <span className="chat-usage-section-actions">
                    {signIn?.enabled && <ChatSignIn compact harness={harness} label={label} login={signIn}
                        onSignedIn={signIn.methods.includes('code') ? signedIn : undefined} />}
                    {supportsUsage && <IconButton
                        label={`Refresh usage for ${label}`}
                        tooltip
                        icon={<ReloadOutlined aria-hidden />}
                        onClick={() => void refresh()}
                        loading={loading} aria-busy={loading}
                    />}
                    <HarnessConfigurationButton harness={harness} />
                </span>
            </div>
            {signIn && !signIn.enabled && <ChatSignIn compact harness={harness} label={label} login={signIn} />}
            {supportsUsage ? <ChatUsagePanel usage={usage} loading={loading} error={error} />
                : <div className="usage-panel usage-panel--muted">This harness does not report account usage.</div>}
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
                        supportsUsage={entry.supportsUsage}
                    />
                ))}
            </AsyncList>
        </div>
    );
};
