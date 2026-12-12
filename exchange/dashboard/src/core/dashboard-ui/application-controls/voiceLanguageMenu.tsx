import React from 'react';
import { CheckOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { LanguageFlag } from '../../ui-foundation/language/LanguageFlag';

const locales = [
    { id: 'en-US', label: 'English (US)' },
    { id: 'fr-FR', label: 'Français' },
    { id: 'de-DE', label: 'Deutsch' },
    { id: 'zh-CN', label: '中文' },
];

export const voiceLanguageMenuKey = (locale: string): string => `voice-language-${locale}`;

export const voiceLanguageMenuItems = (
    active: string,
    setLanguage: (locale: string) => void,
): NonNullable<MenuProps['items']> =>
    locales.map(({ id, label }) => ({
        key: voiceLanguageMenuKey(id),
        role: 'menuitemradio',
        'aria-checked': id === active,
        icon: <LanguageFlag lang={id} decorative />,
        extra: id === active ? <CheckOutlined aria-hidden /> : undefined,
        label,
        onClick: () => setLanguage(id),
    }));
