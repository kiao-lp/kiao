import { asKiaoTheme, definitions, type KiaoTheme } from './themes/index.js';

/** Colours shared by every diagram renderer, for one theme. */
export interface KiaoDiagramPalette {
    /** Diagram background — always the page's own. */
    pageBg: string;
    /** Box fill — a light grey over the page. */
    boxFill: string;
    /** Box outline — contrasted with the page, below the text inside. */
    boxBorder: string;
    /** Text inside a box. */
    boxText: string;
    /** Lines and arrows between boxes, and their labels. */
    edge: string;
    /** Fill of what holds other shapes (packages, clusters, groups). */
    groupBg: string;
    /** Fill of notes and callouts. */
    noteBg: string;
    /** Header band of class boxes. */
    headerBg: string;
    /** Start/end dots and other small accents. */
    accent: string;
}

export { KIAO_DIAGRAM_GEOMETRY } from './themes/diagram-geometry.js';

export function kiaoDiagramPalette(id: KiaoTheme): KiaoDiagramPalette {
    const { colors, diagram } = definitions[asKiaoTheme(id)];
    return {
        ...diagram,
        pageBg: colors.bg,
        boxBorder: colors.muted,
        boxText: colors.text,
        edge: colors.muted,
    };
}

/** Paper diagrams use the light palette on a white page. */
export function kiaoDiagramPdfPalette(): KiaoDiagramPalette {
    return { ...kiaoDiagramPalette('pro-light'), pageBg: '#ffffff' };
}
