
/** Accepts paths with or without leading/trailing slashes. */
export const extractName = (path: string): string => {
    if (!path) return "";
    const cleanPath = (path.length > 1 && path.endsWith('/')) ? path.slice(0, -1) : path;
    const parts = cleanPath.split('/');
    return parts.pop() || "";
}

/** Quote data-derived search terms to preserve exact case, spaces and literal leading negation signs. */
export const quoteSearchTerm = (term: string): string =>
    `"${term.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Windows-invalid names; colon also delimits link-fixer tokens, and # opens URL fragments. */
const FORBIDDEN_IN_NAME = /[:*?"<>|#\u0000-\u001F\u007F]/g;

const PATH_SEPARATORS = /[/\\]/g;

/** Windows reserves these even with an extension. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** UTF-8 bytes; leaves room below filesystem limits for extensions and appended docIds. */
const MAX_NAME_BYTES = 180;

const byteLengthOf = (s: string): number => new TextEncoder().encode(s).length;

/** UTF-8 byte limit; never split a character. */
const truncateToBytes = (s: string, max: number): string => {
    if (byteLengthOf(s) <= max) return s;
    let out = '';
    let bytes = 0;
    for (const rune of s) {
        const size = byteLengthOf(rune);
        if (bytes + size > max) break;
        out += rune;
        bytes += size;
    }
    return out;
};

/** Leading dots hide documents from store passes; Windows silently drops trailing dots/spaces. */
const trimNameEnds = (s: string): string => s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');

/** Preserve readable Unicode titles; replace separators with hyphens. Fallback is returned verbatim and must be path-safe. */
export const toStoreName = (title: string, fallback = ''): string => {
    const cleaned = trimNameEnds(
        (title ?? '')
            .normalize('NFC')
            .replace(PATH_SEPARATORS, '-')
            .replace(FORBIDDEN_IN_NAME, '')
            .replace(/\s+/g, ' '));
    const capped = trimNameEnds(truncateToBytes(cleaned, MAX_NAME_BYTES));
    if (capped === '' || WINDOWS_DEVICE.test(capped.split('.')[0])) return fallback;
    return capped;
};

/**
 * Turn a file API path such as `units/abc/cadre.md` into a raw DCMS link, `/units/abc/cadre.md`.
 * The empty path becomes `/`. Document-relative Markdown destinations use their own base.
 */
export const dcmsLinkOf = (path: string): string => `/${path.replace(/^\/+/, '')}`;

/** @deprecated Use dcmsLinkOf. */
export const storeLinkOf = dcmsLinkOf;

/** Convert the raw path of a DCMS link to the slashless form returned as `FileDto.path`. */
export const storePathOf = (link: string): string => link.replace(/^\/+/, '');

/** Hybridflow links are independent of the origin and Dashboard's mount point. */
export const HYBRIDFLOW_BOARDS = '/hybridflow/boards';

export const hybridflowLinkOf = (board: string, flowNodeId?: string): string => {
    const base = `${HYBRIDFLOW_BOARDS}/${encodeURIComponent(board)}`;
    return flowNodeId === undefined ? base : `${base}/flow-nodes/${encodeURIComponent(flowNodeId)}`;
};

/** Only complete board and node destinations are valid tool inputs. */
export const parseHybridflowLink = (link: string): { board: string; flowNodeId?: string } | null => {
    if (!link.startsWith(HYBRIDFLOW_BOARDS + '/')) return null;
    const parts = link.slice(HYBRIDFLOW_BOARDS.length + 1).split('/');
    const [board, kind, id] = parts;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(board)) return null;
    if (parts.length === 1) return { board };
    if (parts.length !== 3 || kind !== 'flow-nodes' || !/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    return { board, flowNodeId: id };
};
