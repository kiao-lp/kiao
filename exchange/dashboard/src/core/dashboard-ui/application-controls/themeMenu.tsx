import { CheckOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { KIAO_THEMES, type KiaoTheme, type ThemeMode } from 'kiao-style';

/** A theme is offered under the brightness it wears. */
export const themeModeIcon = (mode: ThemeMode): string => (mode === 'dark' ? '🌙' : '☀️');

/** The menu key a theme is offered under, and what marks it as the one in use. */
export const themeMenuKey = (theme: KiaoTheme): string => `theme-${theme}`;

/** Build menu entries from the theme registry. The caller sets the selected key. */
export const themeMenuItems = (
    active: KiaoTheme,
    setTheme: (next: KiaoTheme) => void,
): NonNullable<MenuProps['items']> =>
    KIAO_THEMES.map(({ id, label, mode }) => ({
        key: themeMenuKey(id),
        role: 'menuitemradio',
        'aria-checked': id === active,
        icon: <span aria-hidden="true">{themeModeIcon(mode)}</span>,
        extra: id === active ? <CheckOutlined aria-hidden="true" /> : undefined,
        label,
        onClick: () => setTheme(id),
    }));
