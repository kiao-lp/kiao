import { asKiaoTheme, definitions, type KiaoTheme, type ThemeMode } from './index.ts';

export { KIAO_DIAGRAM_GEOMETRY } from './diagram-geometry.ts';

export function kiaoCanvasTheme(id: KiaoTheme) {
    const { colors, diagram, canvas } = definitions[asKiaoTheme(id)];
    const border = canvas?.border ?? colors.border;
    return {
        bg: colors.bg,
        accentBg: diagram.boxFill,
        text: colors.text,
        border,
        boxBorder: border,
        muted: canvas?.muted ?? colors.muted,
        link: canvas?.link ?? colors.link,
    };
}

/** The editor's local light/dark switch can differ from the surrounding application's mode. */
export function canvasCssVariables(mode: ThemeMode) {
    const prefix = `--diagram-canvas-${mode}`;
    return {
        bg: `${prefix}-bg`,
        accentBg: `${prefix}-fill`,
        text: `${prefix}-text`,
        border: `${prefix}-border`,
        boxBorder: `${prefix}-box-border`,
        muted: `${prefix}-muted`,
        link: `${prefix}-link`,
    };
}
