import type { ThemeConfig } from 'antd';

export type ThemeMode = 'dark' | 'light';

export interface ThemeColors {
    bg: string;
    text: string;
    accent: string;
    /** Container surface used by Ant Design. The page's secondary surface can differ. */
    accentBg: string;
    border: string;
    muted: string;
    textDisabled: string;
    link: string;
    linkVisited: string;
    code: string;
    codeBg: string;
    inputBg: string;
    inputBgFocus: string;
}

export const KIAO_CONTROL_TYPOGRAPHY = { fontSize: 14, fontWeight: 400 } as const;

export interface ThemeMetrics {
    fontFamily: string;
    fontSize: number;
    controlFontSize: number;
    controlFontWeight: number;
    headingAlign: 'left' | 'right' | 'center' | 'start' | 'end';
    controlRadius: number;
    cardRadius: number;
    warningRadius: number;
    uploadRadius: number;
    antRadius: number;
    antRadiusLarge: number;
    antRadiusSmall: number;
    antCardRadius: number;
    antControlHeight: number;
}

export const charter: ThemeMetrics = {
    fontFamily: '"Atkinson Hyperlegible", "Inter", sans-serif',
    fontSize: 15,
    controlFontSize: KIAO_CONTROL_TYPOGRAPHY.fontSize,
    controlFontWeight: KIAO_CONTROL_TYPOGRAPHY.fontWeight,
    headingAlign: 'center',
    controlRadius: 20,
    cardRadius: 27,
    warningRadius: 13,
    uploadRadius: 20,
    antRadius: 8,
    antRadiusLarge: 20,
    antRadiusSmall: 10,
    antCardRadius: 26,
    antControlHeight: 40,
};

export const proMetrics: ThemeMetrics = {
    fontFamily: '"Atkinson Hyperlegible Next Variable", "Segoe UI", system-ui, sans-serif',
    fontSize: 16, controlFontSize: 15, controlFontWeight: 400,
    headingAlign: 'start', controlRadius: 4, cardRadius: 5, warningRadius: 3, uploadRadius: 5,
    antRadius: 4, antRadiusLarge: 5, antRadiusSmall: 3, antCardRadius: 5, antControlHeight: 36,
};

export type CssTokens = Record<`--${string}`, string>;

type Ink = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'violet' | 'pink' | 'brown' | 'grey';
type PaletteToken = `--color-${Ink}-bg` | `--mindmap-relation-${Ink}` | `--heading-${1 | 2 | 3 | 4 | 5 | 6}`
    | '--text-bold' | '--text-italic' | '--table-odd' | '--table-even' | '--notice-bg'
    | '--inner-area-bg' | '--warning-bg' | '--state-pointed-bg' | '--state-selected-bg'
    | '--mindmap-relation' | '--card-shadow';

export interface ThemeDefinition {
    label: string;
    mode: ThemeMode;
    colors: ThemeColors;
    metrics: ThemeMetrics;
    css: Record<PaletteToken, string> & CssTokens;
    ant: {
        success: string;
        warning: string;
        heading: string;
        cardHeader?: string;
        token?: ThemeConfig['token'];
        components?: ThemeConfig['components'];
    };
    diagram: { boxFill: string; groupBg: string; noteBg: string; headerBg: string; accent: string };
    /** Native SVG editors can use distinct grid, secondary text and selection colours. */
    canvas?: { border?: string; muted?: string; link?: string };
    chart: {
        series: readonly [string, string, string, string, string, string, string, string];
        seriesText?: string;
        dropShadow?: string;
        tertiary: string;
        activation?: string;
        alternate?: string;
        alternateSection?: string;
        grid: string;
        today?: string;
        task?: string;
        taskText?: string;
        activeTask: string;
        activeBorder?: string;
        doneTask: string;
        taskDarkText?: string;
        taskLightText?: string;
    };
}
