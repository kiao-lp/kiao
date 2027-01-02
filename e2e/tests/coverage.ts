import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { CDPSession, Page, Request, TestInfo } from '@playwright/test';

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

async function saveSource(session: CDPSession, dir: string, scriptId: string) {
    const { scriptSource } = await session.send('Debugger.getScriptSource', { scriptId });
    if (!scriptSource) return;
    const digest = createHash('sha256').update(scriptSource).digest('hex');
    const path = join(dir, digest + '.js');
    if (!recorded.has(path)) {
        writeFileSync(path, scriptSource);
        recorded.add(path);
    }
    return { digest, bytes: Buffer.byteLength(scriptSource) };
}

type Capture = {
    entries: { file: string; digest: string; functions: unknown[] }[];
    problem?: string;
};

async function trackDocuments(client: CDPSession, dir: string, capture: Capture) {
    const sources = new Map<string, ReturnType<typeof saveSource>>();
    let needsCapture = false;
    let checkpoint = Promise.resolve();

    // Each read resets V8's counters. Keep the deltas together for the
    // profile reader to merge by file and digest across the whole attempt.
    async function collect() {
        const start = capture.entries.length;
        try {
            const { result } = await client.send('Profiler.takePreciseCoverage');
            for (const { url, scriptId, functions } of result) {
                const file = applicationFile(url);
                if (!file) continue;
                const source = await sources.get(scriptId);
                if (!source || !functions.length) {
                    capture.problem ??= `Incomplete V8 capture for ${file} · source bytes=${source?.bytes ?? 0} · functions=${functions.length}`;
                    continue;
                }
                capture.entries.push({ file, digest: source.digest, functions });
            }
            if (needsCapture && capture.entries.length === start)
                capture.problem ??= 'No application scripts after navigation';
        } catch {
            capture.problem ??= 'Could not collect V8 coverage';
        }
        needsCapture = false;
    }

    client.on('Debugger.scriptParsed', ({ scriptId, url }) => {
        if (applicationFile(url)) sources.set(scriptId, saveSource(client, dir, scriptId).catch(() => undefined));
    });
    client.on('Page.frameNavigated', ({ frame }) => {
        if (frame.parentId) return;
        if (needsCapture) capture.problem ??= 'Document replaced before V8 collection';
        needsCapture = frame.url !== 'about:blank';
    });
    client.on('Debugger.paused', ({ callFrames }) => {
        checkpoint = checkpoint.then(async () => {
            if (callFrames[0]?.functionName === 'collectBeforeUnload') await collect();
            await client.send('Debugger.resume');
        }).catch(() => { capture.problem ??= 'Could not resume after V8 collection'; });
    });
    await client.send('Page.enable');
    await client.send('Debugger.enable');
    await client.send('Profiler.enable');
    await client.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    // V8 can discard the old document before a navigation observer runs.
    // Pause in an isolated world until its counters have been read. The
    // harness also dispatches synthetic beforeunload events to flush edits.
    await client.send('Page.addScriptToEvaluateOnNewDocument', {
        worldName: 'coverage',
        source: `if (window === top) addEventListener('beforeunload', function collectBeforeUnload(event) {
            if (event.isTrusted) debugger;
        });`,
    });

    return async () => {
        await checkpoint;
        await collect();
    };
}

export async function measurePage(page: Page, use: (page: Page) => Promise<void>, info: TestInfo) {
    const dir = process.env.E2E_COVERAGE_DIR;
    if (!dir) return use(page);
    info.annotations.push({ type: 'coverage-page' });
    const path = join(dir, info.testId + '-' + info.retry + '.json.gz');
    let requested = false;
    const observe = (request: Request) => {
        if (request.isNavigationRequest() || request.resourceType() === 'script') {
            requested = true;
            page.off('request', observe);
        }
    };
    page.on('request', observe);
    const capture: Capture = { entries: [] };
    let session: CDPSession | undefined;
    let collectLast: (() => Promise<void>) | undefined;
    try {
        session = await page.context().newCDPSession(page);
        collectLast = await trackDocuments(session, dir, capture);
    } catch {
        capture.problem = 'Could not start V8 coverage';
    }

    async function finish(beforeClose = false) {
        if (!pending.delete(page)) return;
        page.off('request', observe);
        if (page.isClosed()) capture.problem ??= 'Page closed before V8 collection';
        else {
            await collectLast?.();
            await session?.detach().catch(() => { capture.problem ??= 'Could not detach V8 session'; });
        }
        const unused = !capture.problem && !capture.entries.length && !requested && page.url() === 'about:blank';
        writeFileSync(path, gzipSync(JSON.stringify({ ...capture, beforeClose, unused })));
    }
    pending.set(page, () => finish(true));
    try {
        await use(page);
    } finally {
        await finish();
    }
}
