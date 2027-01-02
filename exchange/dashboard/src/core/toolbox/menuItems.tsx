import { useEffect, useMemo, useState } from 'react';
import { KeyOutlined, ProductOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import type { HarnessOption } from 'kiao-worker';
import { stackPanelItem, type ToolsMenuItemDeclaration } from '../extensibility/FileBasedPlugin';
import { useWorkerClient } from '../files/service/ui';
import { lazyComponent } from '../ui-foundation/react/lazyComponent';
import { TOOLBOX_CHANGED_EVENT } from './events';
import { HARNESS_PROFILES_TAB_ID, TOOLBOX_PANEL_TITLE, TOOLBOX_TAB_ID, harnessPanelId } from './panelIds';

const CredentialStorePanel = lazyComponent(() => import('../credentials/CredentialStorePanel').then(m => ({ default: m.CredentialStorePanel })));
const ContainerProfilesPanel = lazyComponent(() => import('./ContainerProfilesPanel').then(m => ({ default: m.ContainerProfilesPanel })));
const ToolboxPanel = lazyComponent(() => import('./ToolboxPanel').then(m => ({ default: m.ToolboxPanel })));
const HarnessProfilesPanel = lazyComponent(() => import('./HarnessProfilesPanel').then(m => ({ default: m.HarnessProfilesPanel })));
const HarnessModelsPanel = lazyComponent(() => import('./HarnessModelsPanel').then(m => ({ default: m.HarnessModelsPanel })));

export const toolboxMenuItem: ToolsMenuItemDeclaration = stackPanelItem({
    id: TOOLBOX_TAB_ID,
    title: TOOLBOX_PANEL_TITLE,
    icon: <ProductOutlined aria-hidden />,
    content: <ToolboxPanel />,
    documentation: [{ label: 'Install tools and enable plugins', page: 'quick-guide/configuration.md#install-tools-and-enable-plugins' }],
});

const harnessProfilesPanel: ToolsMenuItemDeclaration = {
    ...stackPanelItem({
        id: HARNESS_PROFILES_TAB_ID,
        title: 'Pi (harness)',
        content: <HarnessProfilesPanel />,
        documentation: [{ label: 'Set up Pi', page: 'quick-guide/pi-harness.md' }],
    }),
    showInMenu: false,
};

export const toolboxPanelItems = (harnesses: HarnessOption[]): ToolsMenuItemDeclaration[] => [
    toolboxMenuItem,
    stackPanelItem({
        id: 'container-profiles',
        title: 'Execution profiles',
        icon: <SafetyCertificateOutlined aria-hidden />,
        content: <ContainerProfilesPanel />,
        documentation: [{ label: 'Set up an execution profile', page: 'deep-dive/container-profiles.md#set-up-the-worker' }],
    }),
    stackPanelItem({
        id: 'credential-store',
        title: 'Credential Store',
        icon: <KeyOutlined />,
        content: <CredentialStorePanel />,
        documentation: [
            { label: 'Manage credentials', page: 'quick-guide/configuration.md#manage-credentials' },
            { label: 'Project credentials for Hybridflow scripts', page: 'deep-dive/kiao-executable.md#project-credentials-for-hybridflow-scripts' },
        ],
    }),
    ...harnesses.map(({ value, label }) => {
        if (value === 'pi') return harnessProfilesPanel;
        const title = `${value === 'claude' ? 'Claude Code' : label} (harness)`;
        const item = stackPanelItem({
            id: harnessPanelId(value),
            title,
            content: <HarnessModelsPanel key={value} harness={value} />,
            documentation: [{ label: 'Choose harness models', page: 'quick-guide/configuration.md#choose-harness-models' }],
        });
        return { ...item, showInMenu: false, panel: { ...item.panel, title } };
    }),
];

export const useToolboxPanelItems = () => {
    const client = useWorkerClient();
    const [harnesses, setHarnesses] = useState<HarnessOption[] | null>(null);
    useEffect(() => {
        let generation = 0;
        const refresh = async () => {
            const current = ++generation;
            try {
                const configurable = await client.getConfigurableHarnesses();
                if (generation === current) setHarnesses(configurable);
            } catch {
                if (generation === current) setHarnesses([]);
            }
        };
        void refresh();
        window.addEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        return () => {
            generation++;
            window.removeEventListener(TOOLBOX_CHANGED_EVENT, refresh);
        };
    }, [client]);
    const items = useMemo(() => toolboxPanelItems(harnesses ?? []), [harnesses]);
    return { items, ready: harnesses !== null };
};
