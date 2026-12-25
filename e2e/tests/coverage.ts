import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Page, Request, TestInfo } from '@playwright/test';

const root = resolve(__dirname, '../..');
const recorded = new Set<string>();
const pending = new WeakMap<Page, () => Promise<void>>();

// A closed tab has already lost its V8 session. Tests that exercise closing a
// tab must finish its capture first, while preserving the actual close.
export async function closePage(page: Page) {
    try {
        await pending.get(page)?.();
    } finally {
        await page.close();
    }
}

function applicationFile(url: string) {
    if (!url.startsWith('http://localhost:')) return;
    const path = decodeURIComponent(new URL(url).pathname).replace(/^\/dashboard\//, '/');
    const file = path.startsWith('/@fs/') ? relative(root, path.slice(4)) : 'exchange/dashboard' + path;
    if (/^(?:exchange\/dashboard|reference\/kiao-(?:worker|style))\/src\/.*\.[cm]?[jt]sx?$/.test(file)) return file;
}

export async function measurePage(page: Page, use: (page: Page) => Promise<void>, info: TestInfo) {
    const dir = process.env.E2E_COVERAGE_DIR;
    if (!dir) return use(page);
    info.annotations.push({ type: 'coverage-page' });
    const captureDir = dir;
    const path = join(dir, info.testId + '-' + info.retry + '.json.gz');
    let requested = false;
    const observe = (request: Request) => {
        if (request.isNavigationRequest() || request.resourceType() === 'script') {
            requested = true;
            page.off('request', observe);
        }
    };
    page.on('request', observe);
    let problem: string | undefined;
    try {
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
    } catch {
        problem = 'Could not start V8 coverage';
    }

    async function finish(beforeClose = false) {
        if (!pending.delete(page)) return;
        page.off('request', observe);
        const entries = [];
        if (page.isClosed()) problem ??= 'Page closed before V8 collection';
        if (!problem) {
            try {
                const scripts = await page.coverage.stopJSCoverage();
                for (const { url, source, functions } of scripts) {
                    const file = applicationFile(url);
                    if (!file) continue;
                    if (!source || !functions.length) {
                        problem ??= 'Missing source or V8 ranges for ' + file;
                        continue;
                    }
                    // Many pages load the same transformed code. Keep one copy per digest.
                    const digest = createHash('sha256').update(source).digest('hex');
                    if (!recorded.has(digest)) {
                        writeFileSync(join(captureDir, digest + '.js'), source);
                        recorded.add(digest);
                    }
                    entries.push({ file, digest, functions });
                }
            } catch {
                problem = 'Could not collect V8 coverage';
            }
        }
        const unused = !problem && !entries.length && !requested && page.url() === 'about:blank';
        writeFileSync(path, gzipSync(JSON.stringify({ entries, beforeClose, unused, problem })));
    }
    pending.set(page, () => finish(true));
    try {
        await use(page);
    } finally {
        await finish();
    }
}
