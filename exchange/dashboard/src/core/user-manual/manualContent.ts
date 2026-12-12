import { MANUAL_INDEX } from './manualNavigation';

const DOCUMENTS = import.meta.glob<string>('../../../../../docs/user-manual/**/*.md', {
    query: '?raw', import: 'default', eager: true,
});
const IMAGES = import.meta.glob<string>('../../../../../docs/user-manual/**/*.{avif,gif,jpg,jpeg,png,svg,webp}', {
    query: '?url', import: 'default', eager: true,
});
const MANUAL_ROOT = '/docs/user-manual/';
const SOURCE_PREFIX = `../../../../..${MANUAL_ROOT}`;
const REPOSITORY = 'https://github.com/kiao-lp/kiao';
const RAW_REPOSITORY = 'https://raw.githubusercontent.com/kiao-lp/kiao/main';

export const manualMarkdown = (page: string): string | undefined => DOCUMENTS[SOURCE_PREFIX + page];

export const decodeManualPath = (path: string): string => {
    try {
        return decodeURIComponent(path);
    } catch {
        return path;
    }
};

const relativeTarget = (page: string, href: string): URL | null => {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return null;
    const source = page.split('/').map(encodeURIComponent).join('/');
    return new URL(href, `https://kiao.invalid${MANUAL_ROOT}${source}`);
};

const inManual = (path: string): string | null => path.startsWith(MANUAL_ROOT)
    ? decodeManualPath(path.slice(MANUAL_ROOT.length)) : null;

export const resolveManualLink = (page: string, href: string): { page: string } | { href: string } => {
    const target = relativeTarget(page, href);
    if (!target) return { href };

    const { pathname, search, hash } = target;
    const local = inManual(pathname === MANUAL_ROOT.slice(0, -1) ? MANUAL_ROOT : pathname);
    if (local !== null) {
        const path = pathname.endsWith('/') || local === '' ? local + MANUAL_INDEX : local;
        if (path.endsWith('.md')) return { page: path + hash };
        const image = IMAGES[SOURCE_PREFIX + path];
        if (image) return { href: image };
    }
    const view = pathname.endsWith('/') ? 'tree' : 'blob';
    return { href: `${REPOSITORY}/${view}/main${pathname}${search}${hash}` };
};

export const resolveManualImage = (page: string, src: string): string => {
    const target = relativeTarget(page, src);
    if (!target) return src;
    const local = inManual(target.pathname);
    return (local !== null && IMAGES[SOURCE_PREFIX + local]) || `${RAW_REPOSITORY}${target.pathname}`;
};
