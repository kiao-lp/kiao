export const BOARD_LINK_STYLES = {
    curves: 'A · Adaptive curves',
    lanes: 'B · Rounded lanes',
    straight: 'Straight lines',
} as const;

export type BoardLinkStyle = keyof typeof BOARD_LINK_STYLES;

export const DEFAULT_LINK_STYLE: BoardLinkStyle = 'curves';

export const isBoardLinkStyle = (value: unknown): value is BoardLinkStyle =>
    typeof value === 'string' && Object.hasOwn(BOARD_LINK_STYLES, value);
