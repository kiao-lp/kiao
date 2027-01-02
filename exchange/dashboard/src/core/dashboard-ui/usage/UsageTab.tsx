import React, { useEffect, useMemo, useState } from 'react';
import { Progress } from 'antd';
import { DashboardOutlined, ReloadOutlined } from '@ant-design/icons';
import type { DiskUsage } from 'kiao-worker';
import { useDashboardConfig } from '../../config/DashboardConfig-ctx';
import { usePluginCapabilities } from '../../extensibility/PluginList-ctx';
import { useWorkerClient } from '../../files/service/ui';
import { IconButton } from '../../ui-foundation/toolbar/IconButton';
import { ToolBarTabRegistration, type ToolBarTab } from '../toolbars/ToolBars-ctx';
import { HARNESS_USAGE_CAPABILITY, USAGE_TAB_ID, type HarnessUsageContribution } from './usageTabContract';
import './UsageTab.css';

const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
    const index = Math.floor(Math.log(bytes) / Math.log(1024));
    const amount = Math.round(bytes / 1024 ** index * 100) / 100;
    return `${amount} ${units[index]}`;
};

const DiskUsageSection: React.FC = () => {
    const client = useWorkerClient();
    const [disk, setDisk] = useState<DiskUsage | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshCount, setRefreshCount] = useState(0);

    useEffect(() => {
        let current = true;
        setLoading(true);
        client.getDiskUsage().then(usage => {
            if (current) setDisk(usage.totalSpace > 0 ? usage : null);
        }, cause => {
            if (!current) return;
            console.error('Could not read disk usage', cause);
            setDisk(null);
        }).finally(() => {
            if (current) setLoading(false);
        });
        return () => { current = false; };
    }, [client, refreshCount]);

    const used = disk ? disk.totalSpace - disk.freeSpace : 0;
    return (
        <section className="usage-section" aria-label="Disk usage">
            <div className="usage-section-head">
                <span className="usage-section-title">Disk usage</span>
                <IconButton label="Refresh disk usage" tooltip icon={<ReloadOutlined aria-hidden />}
                    loading={loading} aria-busy={loading} onClick={() => setRefreshCount(count => count + 1)} />
            </div>
            {disk ? (
                <div className="usage-panel">
                    <div className="usage-row">
                        <Progress className="usage-progress" percent={Math.round(used / disk.totalSpace * 100)}
                            status="normal" railColor="var(--chat-usage-rail)" strokeColor="var(--chat-usage-fill)"
                            size="small" aria-label="Disk space used" />
                        <div className="usage-caption">{formatBytes(used)} / {formatBytes(disk.totalSpace)} used</div>
                    </div>
                </div>
            ) : (
                <div className="usage-panel usage-panel--muted" role="status">
                    {loading ? 'Loading disk usage…' : 'Disk usage unavailable.'}
                </div>
            )}
        </section>
    );
};

export const UsageTabRegistration: React.FC = () => {
    const { chatEnabled } = useDashboardConfig();
    const capability = usePluginCapabilities()[HARNESS_USAGE_CAPABILITY] as HarnessUsageContribution[] | undefined;
    const harnessUsage = chatEnabled ? capability?.[0] : undefined;
    const tab = useMemo<ToolBarTab>(() => ({
        id: USAGE_TAB_ID,
        title: 'Usage',
        icon: <DashboardOutlined />,
        defaultBar: 'left',
        render: () => (
            <div className="usage-tab">
                {harnessUsage && <harnessUsage.Sections />}
                <DiskUsageSection />
            </div>
        ),
        documentation: [
            { label: 'Check disk usage', page: 'quick-guide/dashboard.md#check-disk-usage' },
            ...(harnessUsage?.documentation ?? []),
        ],
    }), [harnessUsage]);
    return <ToolBarTabRegistration tab={tab} />;
};
