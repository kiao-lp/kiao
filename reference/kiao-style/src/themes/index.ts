import { dark } from './dark.ts';
import { proDark } from './pro-dark.ts';
import { proLight } from './pro-light.ts';
import type { ThemeDefinition, ThemeMode } from './model.ts';

/** Declaration order is also the order of the theme menu. */
export const definitions = { dark, 'pro-light': proLight, 'pro-dark': proDark } satisfies Record<string, ThemeDefinition>;
export type KiaoTheme = keyof typeof definitions;
export type { ThemeMode };
export interface KiaoThemeDescriptor {
    id: KiaoTheme;
    label: string;
    mode: ThemeMode;
}

export const KIAO_THEMES: readonly KiaoThemeDescriptor[] = (Object.keys(definitions) as KiaoTheme[]).map(id => {
    const { label, mode } = definitions[id];
    return { id, label, mode };
});

export const DEFAULT_KIAO_THEME: KiaoTheme = 'pro-light';

export function isKiaoTheme(value: unknown): value is KiaoTheme {
    return typeof value === 'string' && Object.hasOwn(definitions, value);
}

export function asKiaoTheme(value: unknown): KiaoTheme {
    // Preserve the brightness of a saved preference for the former dark palette.
    if (value === 'sober-dark') return 'dark';
    return isKiaoTheme(value) ? value : DEFAULT_KIAO_THEME;
}

export function themeMode(id: KiaoTheme): ThemeMode {
    return definitions[asKiaoTheme(id)].mode;
}
