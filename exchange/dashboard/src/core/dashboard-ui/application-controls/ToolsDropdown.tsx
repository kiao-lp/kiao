import React, { useRef, useState } from 'react';
import { IconButton } from '../../ui-foundation/toolbar/IconButton';
import { Button, Dropdown, Flex, MenuProps } from 'antd';
import { AppstoreOutlined, BookOutlined, MoreOutlined, SearchOutlined } from '@ant-design/icons';
import { themeMode } from 'kiao-style';
import { useTheme } from '../../ui-foundation/theme/ThemeContext';
import { themeMenuItems, themeMenuKey, themeModeIcon } from './themeMenu';
import { KEEP_MENU_IN_VIEWPORT } from '../../ui-foundation/interactions/menuPlacement';
import { useNavigate } from 'react-router-dom';
import { useShowMenuItems } from './ShowMenu';
import { useToolBarsOptional } from '../toolbars/ToolBars-ctx';
import { MANUAL_INDEX, useManualNavigation } from '../../user-manual/manualNavigation';
import { useToolsMenu } from './ToolsMenu-ctx';
import { useAppRoutes } from '../../app-routes';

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
    const trigger = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const navigate = useNavigate();
    // The pages plugins own that are not documents. Each one that says how it is reached
    // gets an entry here, so claiming a URL prefix is also the way in to it.
    const pages = useAppRoutes();
    const showItems = useShowMenuItems();
    const bars = useToolBarsOptional();
    const tools = useToolsMenu();
    const { go: openManual } = useManualNavigation();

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
        extra: 'Ctrl+Shift+F',
        'aria-keyshortcuts': 'Control+Shift+F Meta+Shift+F',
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
        ...(tools?.items ?? []).filter(item => item.showInMenu !== false).map(item => ({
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
    sections.push([
        {
            key: 'theme',
            icon: <span aria-hidden="true">{themeModeIcon(themeMode(theme))}</span>,
            label: 'Theme',
            children: themeMenuItems(theme, setTheme),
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
    const items: MenuProps['items'] = sections.flatMap((section, index) =>
        index === 0 ? section : [{ type: 'divider' as const, key: `sep-${index}` }, ...section],
    );

    return (
        <Dropdown
            {...KEEP_MENU_IN_VIEWPORT}
            autoFocus
            open={open}
            onOpenChange={setOpen}
            menu={{ items, selectable: true, selectedKeys: [themeMenuKey(theme)] }}
            trigger={['click']}
            placement="bottomLeft"
        >
            <IconButton ref={trigger} label="Tools" tooltip icon={<MoreOutlined aria-hidden />}
                aria-haspopup="menu" aria-expanded={open} />
        </Dropdown>
    );
};
