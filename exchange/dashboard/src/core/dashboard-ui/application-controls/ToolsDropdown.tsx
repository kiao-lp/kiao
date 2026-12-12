import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from '../../ui-foundation/toolbar/IconButton';
import { Button, Dropdown, Flex, MenuProps, Modal } from 'antd';
import { message } from '../../ui-foundation/feedback/message';
import { AppstoreOutlined, BookOutlined, DownloadOutlined, MoreOutlined, SearchOutlined } from '@ant-design/icons';
import { themeMode } from 'kiao-style';
import { useTheme } from '../../ui-foundation/theme/ThemeContext';
import { themeMenuItems, themeMenuKey, themeModeIcon } from './themeMenu';
import { voiceLanguageMenuItems, voiceLanguageMenuKey } from './voiceLanguageMenu';
import { LanguageFlag } from '../../ui-foundation/language/LanguageFlag';
import { useVoiceInput } from '../../ui-foundation/voice-input/VoiceInputContext';
import { KEEP_MENU_IN_VIEWPORT } from '../../ui-foundation/interactions/menuPlacement';
import { useWorkerClient } from 'src/core/files/service/ui';
import { DiskUsage, WorkerClient } from 'src/core/files/service';
import { useNavigate } from 'react-router-dom';
import { useGitDiffOptional } from '../../git/GitDiff-ctx';
import { useDashboardConfig } from '../../config/DashboardConfig-ctx';
import { useShowMenuItems } from './ShowMenu';
import { useToolBarsOptional } from '../toolbars/ToolBars-ctx';
import { MANUAL_INDEX, useManualNavigation } from '../../user-manual/manualNavigation';
import { useToolsMenu } from './ToolsMenu-ctx';
import { useAppRoutes } from '../../app-routes';

const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
};

const unicodeChars = [
    '⚠️', '🔍', '🧠', '✔️', '❌', '❓', '❗', '⭐', '🔥', '💡',
    '🔎', '✅', '⚙️', '🧩', '📦', '🔗', '🐳', '🌐', '💬',
    '☒', '☐', '▣', '⚠', '📍', '📧', '▶️', '📹', '★', '🌍',
    '🇬🇧', '🇺🇸', '🇨🇳', '🇩🇪', '🇫🇷', '🇨🇭',
    '📐', '🎨', '🖥️', '</>', '🏡'
];

export interface ToolsDropdownProps {
    /** Extra menu items contributed by the currently active plugin, shown above the common tools. */
    extraItems?: MenuProps['items'];
    onSearch?: () => void;
}

export const ToolsDropdown: React.FC<ToolsDropdownProps> = ({ extraItems, onSearch }) => {
    const { theme, setTheme } = useTheme();
    const { language, setLanguage } = useVoiceInput();
    const trigger = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const workerClient = useWorkerClient();
    const [diskUsage, setDiskUsage] = useState<DiskUsage | null>(null);
    const [gitPulling, setGitPulling] = useState(false);
    const navigate = useNavigate();
    // The pages plugins own that are not documents. Each one that says how it is reached
    // gets an entry here, so claiming a URL prefix is also the way in to it.
    const pages = useAppRoutes();
    const gitDiff = useGitDiffOptional();
    const { gitEnabled } = useDashboardConfig();
    const showItems = useShowMenuItems();
    const bars = useToolBarsOptional();
    const tools = useToolsMenu();
    const { go: openManual } = useManualNavigation();

    useEffect(() => {
        const fetchDiskUsage = async () => {
            try {
                const fs = workerClient as WorkerClient;
                if (fs.getDiskUsage) {
                    const usage = await fs.getDiskUsage();
                    setDiskUsage(usage);
                }
            } catch (e) {
                console.error('Failed to fetch disk usage', e);
            }
        };
        fetchDiskUsage();
    }, [workerClient]);

    const handleGitPull = useCallback(async () => {
        if (gitPulling) return;
        setGitPulling(true);
        try {
            const r = await workerClient.gitPull();
            if (r.ok) {
                message.success({ content: 'Git pull ✓', duration: 2 });
            } else {
                Modal.error({ title: 'Git pull failed', content: <pre className="git-output">{r.output}</pre> });
            }
        } catch (e: any) {
            message.error(`Git pull failed: ${e?.message ?? e}`);
        } finally {
            setGitPulling(false);
            gitDiff?.requestRefresh();
        }
    }, [gitPulling, workerClient, gitDiff]);

    const diskLabel = diskUsage
        ? (() => {
            const usedSpace = diskUsage.totalSpace - diskUsage.freeSpace;
            const pct = diskUsage.totalSpace > 0
                ? Math.round((usedSpace / diskUsage.totalSpace) * 100)
                : 0;
            return `Disk: ${pct}% (${formatBytes(usedSpace)} / ${formatBytes(diskUsage.totalSpace)})`;
        })()
        : null;

    const unicodePalette = (
        <Flex gap="small" wrap="wrap" style={{ maxWidth: '200px' }}>
            {unicodeChars.map(char => (
                <Button key={char} size="small" onClick={() => navigator.clipboard.writeText(char)}>
                    {char}
                </Button>
            ))}
        </Flex>
    );

    type Section = NonNullable<MenuProps['items']>;
    const sections: Section[] = [];
    if (extraItems && extraItems.length > 0) sections.push(extraItems);
    const searchItem = onSearch && {
        key: 'search',
        label: 'Search',
        icon: <SearchOutlined aria-hidden />,
        extra: 'Ctrl+F',
        'aria-keyshortcuts': 'Control+F Meta+F',
        onClick: () => {
            trigger.current?.focus();
            onSearch();
        },
    };
    sections.push([
        ...(searchItem ? [searchItem] : []),
        {
            key: 'user-manual',
            label: 'User manual',
            icon: <BookOutlined aria-hidden />,
            onClick: () => openManual(MANUAL_INDEX),
        },
    ]);
    // The pages that are not documents. Before the Show menu, because they are places to go
    // rather than ways to arrange where you already are. A page whose menu names a tab opens
    // that lateral panel instead of navigating.
    const destinations: Section = [
        ...(tools?.items ?? []).map(item => ({
            key: `plugin-tool-${item.id}`,
            icon: item.icon,
            label: item.label,
            disabled: !tools?.openPanel,
            onClick: () => tools?.openPanel?.({ ...item.panel, id: item.id }),
        })),
        ...pages.filter(page => page.menu).map(page => ({
            key: `page-${page.prefix}`,
            icon: page.menu!.icon,
            label: page.menu!.label,
            onClick: () => {
                const tabId = page.menu!.showTab;
                if (tabId && bars) bars.showTab(tabId);
                else navigate(page.prefix);
            },
        })),
    ];
    if (destinations.length > 0) sections.push(destinations);
    if (showItems && showItems.length > 0) sections.push(showItems);
    if (gitEnabled) {
        sections.push([{
            key: 'git-pull',
            icon: <DownloadOutlined />,
            label: 'Git pull',
            onClick: handleGitPull,
            disabled: gitPulling,
        }]);
    }
    sections.push([
        {
            key: 'theme',
            icon: <span aria-hidden="true">{themeModeIcon(themeMode(theme))}</span>,
            label: 'Theme',
            children: themeMenuItems(theme, setTheme),
        },
        {
            key: 'voice-language',
            icon: <span><LanguageFlag lang={language} decorative /></span>,
            label: 'Voice input language',
            children: voiceLanguageMenuItems(language, setLanguage),
        },
        {
            key: 'unicode',
            icon: <AppstoreOutlined />,
            label: 'Unicode Palette',
            children: [
                {
                    key: 'unicode-palette',
                    label: unicodePalette,
                    style: {
                        height: 'auto',
                        lineHeight: 'normal',
                        padding: 8,
                        cursor: 'default',
                        backgroundColor: 'transparent',
                    },
                },
            ],
        },
    ]);
    if (diskLabel) {
        sections.push([{
            key: 'disk',
            label: <span style={{ cursor: 'default' }}>{diskLabel}</span>,
        }]);
    }
    const items: MenuProps['items'] = sections.flatMap((section, index) =>
        index === 0 ? section : [{ type: 'divider' as const, key: `sep-${index}` }, ...section],
    );

    return (
        <Dropdown
            {...KEEP_MENU_IN_VIEWPORT}
            autoFocus
            open={open}
            onOpenChange={setOpen}
            menu={{ items, selectable: true, selectedKeys: [themeMenuKey(theme), voiceLanguageMenuKey(language)] }}
            trigger={['click']}
            placement="bottomLeft"
        >
            <IconButton ref={trigger} label="Tools" tooltip icon={<MoreOutlined aria-hidden />}
                aria-haspopup="menu" aria-expanded={open} />
        </Dropdown>
    );
};
