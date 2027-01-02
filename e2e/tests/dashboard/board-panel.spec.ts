import { DEFAULT_KIAO_THEME, KIAO_THEMES } from '../../../reference/kiao-style/src/themes/index';
import { test, expect, type Locator, type Page, workerApi, resetViewState, flushViewState, showMarkdownEditor } from '../harness';
import { contrast } from '../contrast';
import { openShowSubmenu } from './layout-menu';

const BOARD_TAB = 'hybridflow-ui-board';
const FIRST = 'board-panel-notes.md';
const SECOND = 'board-panel-second.txt';

const board = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'major', name: 'Major', archived: false, revision: 1,
    createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
};

const review = { id: 'review', title: 'Review draft', type: 'human', tags: ['work'], spot: { x: 40, y: 80 } };
const fork = { id: 'fork', title: 'Run branches', type: 'gateway', tags: ['route'], spot: { x: 450, y: 80 } };
const writer = { id: 'writer', title: 'Write conclusion', type: 'ai', tags: ['work'], spot: { x: 40, y: 290 } };

// Stub hybridflow-store responses to exercise the board UI and HTTP client.
const serveBoard = async (page: Page, boards = [board], flowNodes = [review, fork], workflows: { id: string; name: string }[] = []) => {
    await page.route('**/api/{hybridflow,agentic}/**', async route => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^\/api\/(?:hybridflow|agentic)/, '');
        if (path === '/changes') return route.abort();
        const nodes = flowNodes.map(node => ({ ...node, status: 'ready', body: '', settings: {}, onSuccess: {},
            createdAt: board.createdAt, updatedAt: board.updatedAt, revision: 1 }));
        const requested = boards.find(board => path === `/boards/${board.slug}` || path === `/boards/${board.id}`);
        const body = requested
            ? { board: requested, flowNodes: nodes, workflows, cursor: 0 }
            : path === '/boards' ? { boards: boards.filter(board => url.searchParams.has('archived') || !board.archived) }
            : { agents: [], runners: [] };
        await route.fulfill({ json: body });
    });
};

const placeBoard = async (page: Page, area: string) => {
    await openShowSubmenu(page, 'Board');
    await page.getByTestId(`layout-cell-${BOARD_TAB}-${area}`).click();
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    await page.getByTestId(`tool-bar-${area}`).getByRole('tab', { name: 'Board', exact: true }).click();
};

const withSideColumnsClosed = (page: Page) => page.route('**/api/files/config/dashboard-view-state*.json', route =>
    route.fulfill({ json: { version: 1, global: { toolBars: { off: ['left', 'right'] } }, folders: {}, files: {} } }));

test.beforeEach(async ({ page, request }) => {
    await resetViewState();
    await serveBoard(page);
    for (const path of [FIRST, SECOND]) {
        const response = await request.put(`${workerApi()}/update?path=${path}`, {
            multipart: { file: { name: path, mimeType: 'text/markdown',
                buffer: Buffer.from(
                    `[Open board](/hybridflow/boards/major)\n\n[Other notes](/${SECOND})\n\n`
                    + `[Open relative document](./${SECOND})\n\n[Review task](/hybridflow/boards/major/flow-nodes/review)\n`,
                ) } },
        });
        expect(response.ok()).toBeTruthy();
    }
});

test.afterEach(async ({ page, request }) => {
    await flushViewState(page);
    for (const path of [FIRST, SECOND]) {
        await request.delete(`${workerApi()}/delete?path=${path}`);
    }
    await resetViewState();
});

test('board and document have separate panels', async ({ page }) => {
    await page.goto(FIRST);
    await showMarkdownEditor(page);
    const source = page.locator('.cms-document-area .cm-content').first();
    await expect(source).toBeVisible();
    await source.evaluate(element => { element.setAttribute('data-board-probe', 'retained'); });
    await page.getByRole('link', { name: 'Open board', exact: true }).click();

    const center = page.getByTestId('tool-bar-center');
    await expect(center.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('flow-node-card')).toHaveCount(2);
    await expect(source).toHaveAttribute('data-board-probe', 'retained');
    await expect(source).not.toBeVisible();

    await page.getByTestId('flow-node-card').filter({ hasText: 'Review draft' }).click();
    await expect(page.getByTestId('flow-node-panel').getByTestId('flow-node-title'))
        .toHaveValue('Review draft');
    await expect(page.locator('.cms-document-area').getByTestId('central-stack')).toHaveCount(0);

    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.locator('.ant-dropdown-menu:visible').first()
        .getByText('File optimizations…', { exact: true }).click();
    const optimizations = page.getByTestId('central-panel-file-optimizations');
    await expect(optimizations).toBeVisible();
    await expect(center.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await optimizations.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByTestId('board-filter-tag').filter({ hasText: 'work' }).click();
    await expect(page.getByTestId('flow-node-card')).toHaveCount(1);

    await center.getByRole('tab', { name: 'Document', exact: true }).click();
    await expect(source).toBeVisible();
    await expect(source).toHaveAttribute('data-board-probe', 'retained');
    await page.getByRole('link', { name: 'Other notes', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(SECOND.replace('.', '\\.') + '$'));
    await expect(page).toHaveTitle('board-panel-second');
    await expect(source).toBeVisible();
    await expect(source).not.toHaveAttribute('data-board-probe', 'retained');

    await center.getByRole('tab', { name: 'Board', exact: true }).click();
    await expect(page.getByTestId('flow-node-card')).toHaveCount(1);
    await page.getByTestId('flow-node-card').click();
    await expect(page.getByTestId('flow-node-panel').getByTestId('flow-node-title'))
        .toHaveValue('Review draft');

    await placeBoard(page, 'right');
    await expect(page.getByTestId('tool-bar-right').getByTestId('board-panel')).toBeVisible();
    await expect(source).toBeVisible();
    await expect(page.getByTestId('board-filter-count')).toHaveText('1 of 2 shown');
    await flushViewState(page);

    await page.reload();
    await expect(page.getByTestId('tool-bar-right').getByTestId('flow-node-card')).toHaveCount(2);
    await expect(page.getByTestId('tool-bar-left').getByTestId('flow-node-title')).toHaveValue('Review draft');
});

test('contextual board documentation keeps the board mounted and restores it on close', async ({ page }) => {
    await page.goto('hybridflow/boards/major');
    const center = page.getByTestId('tool-bar-center');
    const card = center.getByTestId('flow-node-card').first();
    await expect(card).toBeVisible();
    await card.evaluate(element => element.setAttribute('data-manual-test', 'retained'));

    await center.getByRole('button', { name: 'Panel documentation' }).click();
    await page.getByRole('menuitem', { name: 'Arrange cards on the canvas' }).click();
    await expect(center.getByRole('heading', { name: 'The gestures' })).toBeInViewport();
    const manualAddress = page.url();
    expect(new URL(manualAddress).pathname).toMatch(/\/hybridflow\/boards\/major$/);
    await center.getByRole('button', { name: 'Close user manual' }).click();
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-manual-test', 'retained');

    await page.goto(manualAddress);
    await expect(center.getByRole('heading', { name: 'The gestures' })).toBeInViewport();
    await center.getByRole('button', { name: 'Close user manual' }).click();
    await expect(card).toBeVisible();
});

test('reducing the board zoom shrinks its scrollable width and its cards together', async ({ page }) => {
    await serveBoard(page, [board], [review, { ...writer, spot: { x: 3500, y: 290 } }]);
    await page.goto('hybridflow/boards/major');
    const canvas = page.getByTestId('content-canvas');
    await expect(canvas.getByTestId('content-card')).toHaveCount(2);
    const card = canvas.getByTestId('content-card').first();
    const canvasWidth = () => canvas.evaluate(element => element.scrollWidth);
    const cardWidth = () => card.evaluate(element => element.getBoundingClientRect().width);
    const fullWidth = await canvasWidth();
    const fullCardWidth = await cardWidth();

    await page.getByTestId('board-filter').getByRole('button', { name: 'Zoom', exact: true }).click({ timeout: 10000 });
    await page.getByRole('menuitem', { name: '50%', exact: true }).click({ timeout: 10000 });
    await expect.poll(async () => Math.abs(await canvasWidth() - fullWidth / 2)).toBeLessThanOrEqual(1);
    await expect.poll(cardWidth).toBeCloseTo(fullCardWidth / 2, 0);
});

const openScrollableBoard = async (page: Page) => {
    await serveBoard(page, [board], [
        { ...review, spot: { x: 640, y: 500 } },
        { ...writer, spot: { x: 3200, y: 2500 } },
    ]);
    await page.goto('hybridflow/boards/major');
    const canvas = page.getByTestId('content-canvas');
    const card = canvas.getByTestId('flow-node-card').filter({ hasText: review.title });
    await expect(card).toBeVisible();
    await canvas.evaluate(element => element.scrollTo(520, 390));
    return { canvas, card };
};

test('Ctrl-wheel keeps the pointed board location under the mouse until a scroll boundary', async ({ page }) => {
    const { canvas, card } = await openScrollableBoard(page);
    const zoom = page.getByTestId('board-filter').getByRole('button', { name: 'Zoom', exact: true });
    const pointOnCard = async () => {
        const rect = (await card.boundingBox())!;
        return { x: rect.x + rect.width / 3, y: rect.y + rect.height / 2 };
    };
    const before = await pointOnCard();
    await page.mouse.move(before.x, before.y);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await expect(zoom).toHaveAttribute('aria-description', '125%');
    const after = await pointOnCard();
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);

    await canvas.evaluate(element => element.scrollTo(element.scrollWidth, 0));
    await page.mouse.wheel(0, 120);
    await expect(zoom).toHaveAttribute('aria-description', '100%');
    const atEdges = await canvas.evaluate(element => ({
        right: element.scrollWidth - element.clientWidth - element.scrollLeft,
        top: element.scrollTop,
    }));
    expect(atEdges).toEqual({ right: 0, top: 0 });
    await page.keyboard.up('Control');

    await page.mouse.wheel(0, 120);
    await expect.poll(() => canvas.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(zoom).toHaveAttribute('aria-description', '100%');
});

test('Ctrl-drag pans from a card or empty canvas and preserves the marked cards', async ({ page }) => {
    const { canvas, card } = await openScrollableBoard(page);
    const title = card.getByText(review.title, { exact: true });
    await title.click({ modifiers: ['Control'] });
    await expect(card).toHaveAttribute('data-selected', 'true');
    const scroll = () => canvas.evaluate(element => [element.scrollLeft, element.scrollTop]);
    const [left, top] = await scroll();
    const rect = (await title.boundingBox())!;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(x - 60, y - 40, { steps: 5 });
    await page.keyboard.up('Control');
    await page.mouse.up();
    expect(await scroll()).toEqual([left + 60, top + 40]);
    const panned = (await title.boundingBox())!;
    expect(panned.x).toBeCloseTo(rect.x - 60, 0);
    expect(panned.y).toBeCloseTo(rect.y - 40, 0);
    await expect(card).toHaveAttribute('data-selected', 'true');
    await expect(page).toHaveURL(/\/hybridflow\/boards\/major$/);

    const viewport = (await canvas.boundingBox())!;
    await page.mouse.move(viewport.x + 10, viewport.y + 10);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(viewport.x + 40, viewport.y + 30);
    await expect(canvas.getByTestId('box-select-rect')).toHaveCount(0);
    await page.mouse.up();
    await page.keyboard.up('Control');
    expect(await scroll()).toEqual([left + 30, top + 20]);
    await expect(card).toHaveAttribute('data-selected', 'true');
    await title.click({ modifiers: ['Control'] });
    await expect(card).not.toHaveAttribute('data-selected', 'true');
});

test('selected nodes can be moved to a board inside its folder', async ({ page }) => {
    const folder = { id: 'planning', name: 'Planning' };
    const source = { ...board, folderId: folder.id };
    const target = { ...source, id: 'release', slug: 'release', name: 'Release' };
    const topLevel = { ...board, id: 'inbox', slug: 'inbox', name: 'Inbox' };
    await serveBoard(page, [source, target, topLevel], [review, fork, writer]);
    await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({ json: { folders: [folder] } }));
    await page.route('**/api/hybridflow/boards/release/flow-nodes', route =>
        route.fulfill({ status: 201, json: { flowNodes: [] } }));
    const sourceNodesPath = `/boards/${source.id}/flow-nodes`;
    await page.route(`**/api/hybridflow${sourceNodesPath}`, route => route.fulfill({ status: 204 }));

    await page.goto('hybridflow/boards/major');
    const cards = page.getByTestId('flow-node-card');
    const first = cards.getByText(review.title, { exact: true });
    await first.click({ modifiers: ['Control'] });
    await cards.getByText(writer.title, { exact: true }).click({ modifiers: ['Control'] });
    await first.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move 2 nodes to...' }).hover();

    const branch = page.getByRole('menuitem', { name: 'Planning' });
    const destination = page.getByRole('menuitem', { name: 'Release', exact: true });
    await expect(branch.locator('[data-icon="folder"]')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Inbox', exact: true })).toBeVisible();
    await expect(destination).toHaveCount(0);

    await branch.hover();
    await expect(destination.locator('img')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Major', exact: true })).toHaveCount(0);
    const added = page.waitForRequest(request => request.method() === 'POST'
        && request.url().endsWith('/boards/release/flow-nodes'));
    const removed = page.waitForRequest(request => request.method() === 'DELETE'
        && request.url().endsWith(sourceNodesPath));
    await destination.click();
    expect((await added).postDataJSON().flowNodes.map((node: { title: string }) => node.title))
        .toEqual([review.title, writer.title]);
    expect((await removed).postDataJSON().flowNodes).toEqual([review.id, writer.id]);
    await expect(cards).toHaveCount(1);
});

test('task clicks and browser history keep the board mounted and update its editor', async ({ page, baseURL }) => {
    await serveBoard(page, [board], [review, writer]);
    const boardReads: string[] = [];
    page.on('request', request => {
        const { pathname } = new URL(request.url());
        if (/^\/api\/hybridflow\/(boards\/[^/]+|flow-nodes\/[^/]+\/board)$/.test(pathname)
            && request.method() === 'GET') boardReads.push(pathname);
    });
    await page.goto('hybridflow/boards/major');
    const canvas = page.getByTestId('content-canvas');
    await canvas.evaluate(element => element.setAttribute('data-task-probe', 'retained'));
    const title = page.getByTestId('flow-node-title');
    const taskAddress = (id: string) => new URL(`hybridflow/boards/${board.slug}/flow-nodes/${id}`, baseURL).href;

    for (const task of [review, writer]) {
        await page.getByTestId('flow-node-card').filter({ hasText: task.title }).click();
        await expect(page).toHaveURL(taskAddress(task.id));
        await expect(title).toHaveValue(task.title);
    }

    await page.goBack();
    await expect(page).toHaveURL(taskAddress(review.id));
    await expect(title).toHaveValue(review.title);
    await page.goForward();
    await expect(page).toHaveURL(taskAddress(writer.id));
    await expect(title).toHaveValue(writer.title);
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(new URL('hybridflow/boards/major', baseURL).href);
    await expect(title).toHaveCount(0);
    await expect(canvas).toHaveAttribute('data-task-probe', 'retained');
    expect(boardReads).toEqual(['/api/hybridflow/boards/major']);
});

test('a direct flow node link opens its board and the editor beside it', async ({ page }) => {
    await page.goto('hybridflow/boards/major/flow-nodes/review');
    await expect(page.getByTestId('tool-bar-center').getByTestId('board-panel').getByTestId('flow-node-card'))
        .toHaveCount(2);
    await expect(page.getByTestId('tool-bar-right').getByTestId('flow-node-title')).toHaveValue('Review draft');
    await expect(page).toHaveURL(/\/hybridflow\/boards\/major\/flow-nodes\/review$/);
    await expect(page).toHaveTitle(board.name);
});

test('a link resolves a gateway on the named board and rejects a missing node', async ({ page }) => {
    await page.goto('hybridflow/boards/major/flow-nodes/fork');
    await expect(page.getByTestId('flow-node-title')).toHaveValue(fork.title);
    await expect(page.getByTestId('flow-node-card').filter({ hasText: fork.title })).toHaveAttribute('data-selected', 'true');
    await page.goto('hybridflow/boards/major/flow-nodes/other-board-node');
    await expect(page.getByText('This board has no flow node at this address.')).toBeVisible();
    await expect(page.getByTestId('flow-node-card')).toHaveCount(2);
    await expect(page.getByTestId('flow-node-title')).toHaveCount(0);
});

test('a Tools link keeps the task address and the current tab selection', async ({ page, baseURL }) => {
    const task = new URL('hybridflow/boards/major/flow-nodes/review', baseURL);
    await page.goto(task.href);
    const right = page.getByTestId('tool-bar-right');
    await expect(right.getByTestId('flow-node-title')).toHaveValue(review.title);
    await page.getByTestId('bar-toggle-right').click();
    await expect(right).toHaveCount(0);

    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Tags…' }).click();
    const center = page.getByTestId('tool-bar-center');
    const tags = center.getByRole('dialog', { name: 'Tags', exact: true });
    await expect(tags).toBeVisible();
    const tool = new URL(task);
    tool.searchParams.set('tool', 'tags');
    await expect(page).toHaveURL(tool.href);
    await expect(right).toHaveCount(0);

    await page.reload();
    await expect(tags).toBeVisible();
    await expect(right.getByTestId('flow-node-title')).toHaveValue(review.title);
    await tags.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page).toHaveURL(task.href);
    await expect(center.getByTestId('flow-node-card')).toHaveCount(2);
});

test('document links and task dismissal preserve the Dashboard base and browser history', async ({ page, baseURL }) => {
    const documentUrl = new URL(FIRST, baseURL).href;
    const otherUrl = new URL(SECOND, baseURL).href;
    const taskUrl = new URL('hybridflow/boards/major/flow-nodes/review', baseURL).href;
    const boardUrl = new URL('hybridflow/boards/major', baseURL).href;

    await page.goto(documentUrl);
    const documentRequests: string[] = [];
    page.on('request', request => {
        if (request.resourceType() === 'document') documentRequests.push(request.url());
    });
    await page.getByRole('link', { name: 'Open relative document' }).click();
    await expect(page).toHaveURL(otherUrl);
    await expect(page).toHaveTitle('board-panel-second');
    await page.goBack();
    await expect(page).toHaveURL(documentUrl);

    await page.getByRole('link', { name: 'Review task' }).click();
    await expect(page).toHaveURL(taskUrl);
    const title = page.getByTestId('flow-node-title');
    await expect(title).toHaveValue(review.title);

    await page.getByTestId('content-canvas').click({ position: { x: 20, y: 20 } });
    await expect(page).toHaveURL(boardUrl);
    await expect(title).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(documentUrl);
    await page.goForward();
    await expect(page).toHaveURL(boardUrl);
    await expect(page.getByTestId('flow-node-card')).toHaveCount(2);
    expect(documentRequests).toEqual([]);
});

test('Tools panels follow the central area used, keeping both tabs selected', async ({ page }) => {
    await page.goto(FIRST);
    await showMarkdownEditor(page);
    await page.getByTestId('bar-toggle-center-2').click();
    await placeBoard(page, 'center-2');
    const first = page.getByTestId('tool-bar-center');
    const second = page.getByTestId('tool-bar-center-2');
    const open = async () => {
        await page.getByRole('button', { name: 'Tools', exact: true }).click();
        await page.locator('.ant-dropdown-menu:visible').first()
            .getByText('File optimizations…', { exact: true }).click();
        await expect(page.getByTestId('central-panel-file-optimizations')).toBeVisible();
    };

    await open();
    const panel = page.getByTestId('central-panel-file-optimizations');
    await expect(second.getByTestId('central-panel-file-optimizations')).toBeVisible();
    await expect(first.getByRole('tab', { name: 'Document', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(second.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await panel.getByRole('button', { name: 'Close', exact: true }).click();

    await first.locator('.cm-content').first().click();
    await open();
    await expect(first.getByTestId('central-panel-file-optimizations')).toBeVisible();
    await expect(second.getByTestId('central-panel-file-optimizations')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
});

test('a direct file URL selects Document with both side columns closed', async ({ page }) => {
    await withSideColumnsClosed(page);
    await page.goto(FIRST);

    await expect(page.getByTestId('tool-bar-center').getByRole('tab', { name: 'Document', exact: true }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cms-document-area .configured-markdown-container')).toBeVisible();
    await expect(page.getByTestId('tool-bar-side-left')).toHaveCount(0);
    await expect(page.getByTestId('tool-bar-side-right')).toHaveCount(0);
});

test('a directly opened board can return to the list in the same panel with both side columns closed', async ({ page }) => {
    await withSideColumnsClosed(page);
    await page.goto('hybridflow/boards/major');
    const center = page.getByTestId('tool-bar-center');
    const panel = center.getByTestId('board-panel');
    const backToBoards = panel.getByRole('button', { name: 'Back to boards' });
    await expect(center.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('tool-bar-side-left')).toHaveCount(0);
    await expect(page.getByTestId('tool-bar-side-right')).toHaveCount(0);
    await expect(panel.getByTestId('flow-node-card')).toHaveCount(2);
    await expect(center.getByRole('tab', { name: 'Document', exact: true })).toBeVisible();
    await expect(page).toHaveTitle(board.name);

    await backToBoards.click();
    await expect(page).toHaveURL(/\/hybridflow\/boards$/);
    await expect(panel.getByTestId('boards-page')).toBeVisible();
    await expect(backToBoards).toHaveCount(0);
    await expect(page).toHaveTitle('Boards');
    await expect(center.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('tool-bar-side-left')).toHaveCount(0);
    await expect(page.getByTestId('tool-bar-side-right')).toHaveCount(0);
    await panel.getByTestId('board-row-major').getByRole('link').click();
    await expect(panel.getByTestId('flow-node-card')).toHaveCount(2);
});

test('a rename in another session updates the open task link', async ({ page }) => {
    const storedBoard = { ...board };
    await serveBoard(page, [storedBoard]);
    let announceRename!: () => void;
    const renamed = new Promise<void>(resolve => { announceRename = resolve; });
    await page.route(/\/api\/hybridflow\/changes\?/, async route => {
        await renamed;
        await route.fulfill({ json: {
            changes: [{ seq: 1, at: storedBoard.updatedAt, scope: 'board', kind: 'updated',
                board: storedBoard.id, revision: storedBoard.revision }],
            cursor: 1, more: false,
        } });
    }, { times: 1 });

    await page.goto('hybridflow/boards/major/flow-nodes/review');
    const title = page.getByTestId('flow-node-title');
    await expect(title).toHaveValue(review.title);
    storedBoard.name = 'Release planning';
    storedBoard.slug = 'release-planning';
    storedBoard.revision++;
    announceRename();
    await expect(page).toHaveTitle(storedBoard.name);
    await expect(page).toHaveURL(/\/hybridflow\/boards\/release-planning\/flow-nodes\/review$/);
    await expect(title).toHaveValue(review.title);
});

test('renaming from Board settings keeps the canvas and selection at the new address', async ({ page }) => {
    const storedBoard = { ...board };
    await serveBoard(page, [storedBoard]);
    await page.route(`**/api/hybridflow/boards/${storedBoard.id}`, async route => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        expect(route.request().headers()['if-match']).toBe('1');
        expect(route.request().postDataJSON()).toEqual({ name: 'Release planning', slug: 'release-2026' });
        Object.assign(storedBoard, route.request().postDataJSON());
        storedBoard.revision++;
        return route.fulfill({ json: storedBoard });
    });
    await page.goto('hybridflow/boards/major');
    const canvas = page.getByTestId('content-canvas');
    await canvas.evaluate(element => { element.setAttribute('data-rename-probe', 'retained'); });
    const card = canvas.getByTestId('flow-node-card').filter({ hasText: fork.title });
    await card.click();
    await expect(card).toHaveAttribute('data-selected', 'true');
    await expect(page).toHaveURL(/\/hybridflow\/boards\/major\/flow-nodes\/fork$/);
    await page.getByRole('button', { name: 'Board settings', exact: true }).click();
    const settings = page.getByTestId('board-settings-panel');
    const strip = page.getByRole('toolbar', { name: 'Board settings' });
    await expect(strip.getByRole('button', { name: 'Rename board' })).toHaveCount(0);
    const rename = settings.getByRole('button', { name: 'Rename board' });
    await expect(rename).toHaveText(board.name);
    await rename.click();

    const form = settings.getByRole('form', { name: 'Rename board' });
    await form.getByRole('checkbox', { name: 'Generate ID from name' }).uncheck();
    const id = form.getByRole('textbox', { name: 'Board ID' });
    await expect(id).toBeEditable();
    await id.fill('release-2026');
    await form.getByRole('textbox', { name: 'Board name' }).fill('Release planning');
    await expect(id).toHaveValue('release-2026');
    await id.press('Enter');

    await expect(form).toBeHidden();
    await expect(page).toHaveURL(/\/hybridflow\/boards\/release-2026\/flow-nodes\/fork$/);
    await expect(page).toHaveTitle('Release planning');
    await expect(rename).toHaveText('Release planning');
    await expect(canvas).toHaveAttribute('data-rename-probe', 'retained');
    await expect(card).toHaveAttribute('data-selected', 'true');
});

test('centers the panel title only in the space left between tabs and actions', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 850 });
    await page.goto('hybridflow/boards/major');
    await page.getByRole('button', { name: 'Board settings', exact: true }).click();
    const bar = page.getByTestId('tool-bar-right');
    const caption = bar.locator('.cms-tab-caption > span');
    await expect(caption).toBeVisible();
    const offset = () => caption.evaluate(element => {
        const strip = element.closest('.ant-tabs-nav')!;
        const start = strip.querySelector('.ant-tabs-nav-list')!.getBoundingClientRect().right;
        const end = strip.querySelector('.ant-tabs-extra-content')!.getBoundingClientRect().left;
        const { left, right } = element.getBoundingClientRect();
        return Math.abs((left + right - start - end) / 2);
    });
    await expect.poll(offset).toBeLessThan(2);
    const divider = page.locator('.cms-split-handle:visible').last();
    const bounds = (await divider.boundingBox())!;
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    const narrow = x + (await bar.boundingBox())!.width - 300;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(narrow, y, { steps: 8 });
    await expect(caption).toBeHidden();
    await expect(bar.getByRole('button', { name: 'Link style', exact: true })).toBeInViewport({ ratio: 1 });
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
    await expect(caption).toBeVisible();
    await expect.poll(offset).toBeLessThan(2);
});

test('board creation commands align and space their icons consistently', async ({ page }) => {
    await page.goto('hybridflow/boards/major');
    await page.getByTestId('content-canvas').click({ button: 'right', position: { x: 20, y: 20 } });

    const labels = page.getByRole('menu').getByTestId('new-flow-node');
    await expect(labels.filter({ hasText: 'New Parallel gateway' })).toBeVisible();
    await expect(labels.filter({ hasText: 'New Exclusive gateway' })).toBeVisible();
    await expect(labels.filter({ hasText: 'New Role' })).toBeVisible();
    const positions = await labels.evaluateAll(elements => elements.map(label => {
        const left = label.getBoundingClientRect().left;
        const icon = label.closest('[role="menuitem"]')!.firstElementChild!;
        return { left, gap: left - icon.getBoundingClientRect().right };
    }));
    expect(new Set(positions.map(({ left }) => left)).size).toBe(1);
    expect(new Set(positions.map(({ gap }) => gap)).size).toBe(1);
    expect(positions[0].gap).toBeGreaterThan(0);
});

test('gateway and event titles use the opaque board background', async ({ page }) => {
    const exclusive = { ...fork, id: 'exclusive', type: 'exclusive-gateway', title: 'Choose a route', spot: { x: 40, y: 80 } };
    const shutdown = { ...fork, id: 'shutdown', type: 'shutdown', title: 'Power off', spot: { x: 40, y: 280 } };
    await serveBoard(page, [board], [fork, exclusive, shutdown]);
    await page.goto('hybridflow/boards/major');

    const canvas = page.getByTestId('content-canvas');
    await expect(canvas.getByTestId('flow-node-card')).toHaveCount(3);

    for (const { id: theme } of KIAO_THEMES) {
        await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
        const background = await canvas.evaluate(element => getComputedStyle(element).backgroundColor);
        expect(background).toMatch(/^rgb\(/);
        for (const { title } of [fork, exclusive, shutdown]) {
            await expect(canvas.getByText(title, { exact: true })).toHaveCSS('background-color', background);
        }
    }
});

test('task cards have a distinct resting fill in light mode and readable states in both modes', async ({ page }) => {
    const workflow = { id: 'review-workflow', name: 'Review workflow' };
    const task = { ...review, workflow: workflow.id };
    await serveBoard(page, [board], [task], [workflow]);
    await page.goto('hybridflow/boards/major');

    const canvas = page.getByTestId('content-canvas');
    const group = canvas.getByTestId('content-workflow');
    const card = canvas.getByTestId('flow-node-card');
    await expect(group).toBeVisible();
    await expect(card).toBeVisible();

    for (const { id: theme, mode } of KIAO_THEMES) {
        await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
        await page.mouse.move(0, 0);
        const resting = await card.evaluate(element => getComputedStyle(element).backgroundColor);
        const stateColor = await card.getByTestId('flow-node-card-state').evaluate(element => getComputedStyle(element).color);
        expect(contrast(stateColor, resting), theme).toBeGreaterThanOrEqual(4.5);
        if (mode === 'light') {
            const canvasFill = await canvas.evaluate(element => getComputedStyle(element).backgroundColor);
            const groupFill = await group.evaluate(element => getComputedStyle(element).backgroundColor);
            expect(contrast(resting, canvasFill), theme).toBeGreaterThan(1.25);
            expect(contrast(resting, groupFill), theme).toBeGreaterThan(1.2);
        }

        await page.keyboard.press('Tab');
        await card.focus();
        await expect(card).toHaveCSS('outline-width', '2px');
        await card.hover();
        const hovered = await card.evaluate(element => getComputedStyle(element).backgroundColor);
        expect(hovered, theme).not.toBe(resting);

        await card.press('Control+Enter');
        await expect(card).toHaveAttribute('data-selected', 'true');
        const selected = await card.evaluate(element => getComputedStyle(element).backgroundColor);
        expect(selected, theme).not.toBe(hovered);
        await page.mouse.move(0, 0);
        await expect(card).toHaveCSS('background-color', selected);
        await card.press('Control+Enter');
        await expect(card).not.toHaveAttribute('data-selected');
    }
});

test('context group panels give each field a full row and put workflow actions in the tab bar', async ({ page }) => {
    const workflow = { id: 'review-workflow', name: 'Review', description: 'Review the draft', workflowFolder: '/reviews' };
    const task = { ...review, workflow: workflow.id };
    await serveBoard(page, [board], [task, fork], [workflow]);
    await page.setViewportSize({ width: 2000, height: 850 });
    await page.goto('hybridflow/boards/major');

    const expectFullRows = async (panel: Locator, name: Locator) => {
        const description = panel.getByRole('textbox', { name: 'Short description' });
        const folder = panel.getByRole('textbox', { name: 'Folder' });
        await expect(folder).toBeVisible();
        const panelBox = (await panel.boundingBox())!;
        const [first, second, third] = await Promise.all([name, description, folder].map(async field => (await field.boundingBox())!));
        for (const field of [first, second, third]) {
            expect(field.x).toBeCloseTo(panelBox.x, 0);
            expect(field.width).toBeCloseTo(panelBox.width, 0);
            expect(field.height).toBeCloseTo(23, 0);
        }
        expect(second.y - first.y - first.height).toBeCloseTo(7, 0);
        expect(third.y - second.y - second.height).toBeCloseTo(7, 0);
    };

    await page.getByRole('button', { name: 'Board settings', exact: true }).click();
    const boardPanel = page.getByTestId('board-settings-panel');
    await expectFullRows(boardPanel, boardPanel.getByRole('button', { name: 'Rename board' }));
    await expect(boardPanel.getByRole('textbox', { name: 'Folder' })).toHaveValue('');

    await page.getByTestId('content-workflow').click({ position: { x: 20, y: 12 } });
    const workflowPanel = page.getByTestId('workflow-panel');
    await expectFullRows(workflowPanel, workflowPanel.getByRole('textbox', { name: 'Workflow name' }));
    await expect(workflowPanel.getByRole('textbox', { name: 'Folder' })).toHaveValue(workflow.workflowFolder);

    const bar = page.locator('.cms-tool-bar').filter({ has: workflowPanel });
    const caption = bar.locator('.cms-tab-caption > span');
    await expect(caption).toHaveText('Workflow');
    await expect(caption).toBeVisible();
    const strip = bar.locator(':scope > .ant-tabs > .ant-tabs-nav');
    const remove = strip.getByRole('button', { name: 'Delete workflow' });
    await expect(remove).toBeVisible();
    await expect(workflowPanel.getByRole('button', { name: 'Delete workflow' })).toHaveCount(0);
    const doc = strip.getByRole('button', { name: 'Panel documentation' });
    expect((await doc.boundingBox())!.x).toBeGreaterThan((await remove.boundingBox())!.x);

    const divider = (await page.locator('.cms-split-handle:visible').last().boundingBox())!;
    const x = divider.x + divider.width / 2, y = divider.y + divider.height / 2;
    const narrow = x + (await bar.boundingBox())!.width - 220;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(narrow, y, { steps: 8 });
    await expect(caption).toBeHidden();
    await expect(remove).toBeInViewport({ ratio: 1 });
    await expectFullRows(workflowPanel, workflowPanel.getByRole('textbox', { name: 'Workflow name' }));

    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
    await expect(caption).toBeVisible();
});

test('dragging a board inserts portable Markdown in source and visual mode', async ({ page }) => {
    await page.goto(FIRST);
    await showMarkdownEditor(page);
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
    const boardLink = page.getByTestId('boards-panel').getByTestId('board-row-major').getByRole('link');
    const source = page.locator('.cms-document-area .cm-content').first();
    await source.press('ControlOrMeta+Home');
    await page.keyboard.insertText('Board notes\n\nMore notes\n\n');
    await boardLink.dragTo(source, { targetPosition: { x: 2, y: 2 } });
    await expect(source).toContainText('[Major](/hybridflow/boards/major)');
    const toggle = page.getByRole('button', { name: 'Visual editor', exact: true });
    await toggle.click();
    const visual = page.getByRole('textbox', { name: 'Visual Markdown editor' });
    const links = visual.getByRole('link', { name: 'Major', exact: true });
    await expect(links).toHaveCount(1);
    await boardLink.dragTo(visual.getByText('More notes', { exact: true }), { targetPosition: { x: 1, y: 5 } });
    await expect(links).toHaveCount(2);
    await toggle.click();
    await expect(source).toHaveText(/\[Major\]\(\/hybridflow\/boards\/major\)[\s\S]*\[Major\]\(\/hybridflow\/boards\/major\)/);
});

test('board and file links preserve the selected navigation tab', async ({ page }) => {
    await page.goto(FIRST);

    const left = page.getByTestId('tool-bar-left');
    const center = page.getByTestId('tool-bar-center');
    const treeTab = left.getByRole('tab', { name: 'File tree', exact: true });
    const boardsTab = left.getByRole('tab', { name: 'Boards', exact: true });
    await treeTab.click();
    await page.getByRole('link', { name: 'Open board', exact: true }).click();

    await expect(center.getByRole('tab', { name: 'Board', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(treeTab).toHaveAttribute('aria-selected', 'true');
    await expect(boardsTab).toHaveAttribute('aria-selected', 'false');

    await boardsTab.click();
    await center.getByRole('tab', { name: 'Document', exact: true }).click();
    await page.getByRole('link', { name: 'Other notes', exact: true }).click();

    await expect(page).toHaveURL(new RegExp(SECOND.replace('.', '\\.') + '$'));
    await expect(center.getByRole('tab', { name: 'Document', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(boardsTab).toHaveAttribute('aria-selected', 'true');
    await expect(treeTab).toHaveAttribute('aria-selected', 'false');
});

test('both board lists sort alphabetically and mark the board kept open beside a document', async ({ page }) => {
    await serveBoard(page, [
        { ...board, id: 'zebra', slug: 'zebra', name: 'Zebra', updatedAt: '2026-10-20T00:00:00Z' },
        board,
        { ...board, id: 'alpha', slug: 'alpha', name: 'Alpha', updatedAt: '2026-09-01T00:00:00Z' },
    ]);
    await page.goto(FIRST);
    await page.getByTestId('tool-bar-center').getByRole('tab', { name: 'Board', exact: true }).click();
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();

    const panel = page.getByTestId('boards-panel');
    await page.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), DEFAULT_KIAO_THEME);
    const primaryText = await page.locator('#ui-root').evaluate(element => getComputedStyle(element).color);
    for (const list of [page.getByTestId('boards-page'), panel]) {
        await expect(list.locator('[data-testid^="board-row-"] > a')).toHaveText([
            /^Alpha/, /^Major/, /^Zebra/,
        ]);
        await expect(list.locator('[aria-current="page"]')).toHaveCount(0);
        await expect(list.getByText('Major', { exact: true })).toHaveCSS('color', primaryText);
    }

    const major = panel.getByTestId('board-row-major');
    const alpha = panel.getByTestId('board-row-alpha');
    await major.getByRole('link').click();
    await expect(major.getByRole('link')).toHaveAttribute('aria-current', 'page');
    const selectedBackground = await major.evaluate(row => getComputedStyle(row).backgroundColor);
    expect(selectedBackground).not.toBe(await alpha.evaluate(row => getComputedStyle(row).backgroundColor));
    await major.hover();
    await expect(major).toHaveCSS('background-color', selectedBackground);
    const selectedName = major.getByText('Major', { exact: true });
    await expect(selectedName).toHaveCSS('color', primaryText);
    expect(contrast(primaryText, selectedBackground)).toBeGreaterThanOrEqual(4.5);
    const selectedLink = major.getByRole('link');
    await page.keyboard.press('Tab');
    await selectedLink.focus();
    await expect(selectedLink).toHaveCSS('outline-style', 'solid');
    const focusColor = await selectedLink.evaluate(element => getComputedStyle(element).outlineColor);
    expect(contrast(focusColor, selectedBackground)).toBeGreaterThanOrEqual(3);

    await page.getByTestId('tool-bar-center').getByRole('tab', { name: 'Document', exact: true }).click();
    await page.getByRole('link', { name: 'Other notes', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(SECOND.replace('.', '\\.') + '$'));
    await expect(page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }))
        .toHaveAttribute('aria-selected', 'true');
    await expect(panel).toBeVisible();
    await expect(major.getByRole('link')).toHaveAttribute('aria-current', 'page');

    await alpha.getByRole('link').click();
    await expect(alpha.getByRole('link')).toHaveAttribute('aria-current', 'page');
    await expect(major.getByRole('link')).not.toHaveAttribute('aria-current');
});

test('folder and board names use the same font size in both lists', async ({ page }) => {
    await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({
        json: { folders: [{ id: 'planning', name: 'Planning' }] },
    }));
    await page.goto('hybridflow/boards');
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();

    for (const list of [page.getByTestId('boards-page'), page.getByTestId('boards-panel')]) {
        const boardName = list.getByTestId('board-row-major').getByText('Major', { exact: true });
        const folderName = list.getByRole('button', { name: 'Planning', exact: true })
            .getByText('Planning', { exact: true });
        const nameSize = await boardName.evaluate(element => getComputedStyle(element).fontSize);
        await expect(folderName).toHaveCSS('font-size', nameSize);
    }
});

test('board folders share expansion across lists and restore it after reload', async ({ page, request }) => {
    const major: typeof board & { folderId?: string } = { ...board };
    const old = { ...board, id: 'old', slug: 'old', name: 'Old board', archived: true };
    const folders: { id: string; name: string }[] = [];
    const folderId = '018e4710-986d-4399-b0d1-82b28e2022c2';
    await serveBoard(page, [major, old]);
    await page.route('**/api/hybridflow/folders/boards', async route => {
        if (route.request().method() === 'POST') {
            const folder = { id: folderId, name: route.request().postDataJSON().name };
            folders.push(folder);
            return route.fulfill({ status: 201, json: folder });
        }
        return route.fulfill({ json: { folders } });
    });
    await page.route(`**/api/hybridflow/boards/${major.id}`, async route => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        expect(route.request().headers()['if-match']).toBe(String(major.revision));
        major.folderId = route.request().postDataJSON().folderId || undefined;
        major.revision++;
        return route.fulfill({ json: major });
    });

    await page.goto('hybridflow/boards');
    const full = page.getByTestId('boards-page');
    await expect(full.getByTestId('board-row-major')).toBeVisible();
    const left = page.getByTestId('tool-bar-left');
    await left.getByRole('tab', { name: 'Boards', exact: true }).click();
    const panel = page.getByTestId('boards-panel');
    for (const [bar, list] of [[left, panel], [page.getByTestId('tool-bar-center'), full]]) {
        const strip = bar.locator('.ant-tabs-nav');
        for (const name of ['Reload the boards', 'Create board or folder']) {
            await expect(strip.getByRole('button', { name })).toBeVisible();
            await expect(list.getByRole('button', { name })).toHaveCount(0);
        }
        await expect(list.getByRole('switch', { name: 'Show archived boards' })).toHaveCount(0);
    }
    await expect(panel.getByTestId('board-row-old')).toHaveCount(0);
    const reloaded = page.waitForResponse(response => response.url().endsWith('/api/hybridflow/boards'));
    await left.locator('.ant-tabs-nav').getByRole('button', { name: 'Reload the boards' }).click();
    expect((await reloaded).ok()).toBe(true);

    await left.locator('.ant-tabs-nav').getByRole('button', { name: 'Create board or folder' }).click();
    await page.getByRole('menuitem', { name: 'New folder' }).click();
    const dialog = page.getByRole('dialog', { name: 'New folder' });
    await dialog.getByRole('textbox', { name: 'Folder name' }).fill('Planning');
    const created = page.waitForResponse(response =>
        response.url().endsWith('/folders/boards') && response.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    expect((await created).status()).toBe(201);
    await expect(dialog).toBeHidden();

    const branch = panel.getByRole('button', { name: 'Planning', exact: true });
    await expect(branch).toHaveAttribute('aria-expanded', 'false');
    await expect(full.getByRole('button', { name: 'Planning', exact: true })).toHaveAttribute('aria-expanded', 'false');

    const row = panel.getByTestId('board-row-major');
    await row.getByRole('link').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Copy board as JSON' })).toBeFocused();
    await page.getByRole('menuitem', { name: 'Move board' }).hover();
    await page.getByRole('menuitem', { name: 'Planning', exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(full.getByTestId('board-row-major')).toHaveCount(0);
    await expect(page).toHaveURL(/\/hybridflow\/boards$/);

    const savedExpansion = async () => {
        const response = await request.get(`${workerApi()}/config/dashboard-view-state.json`);
        return response.ok() ? (await response.json()).global.hybridflowBoardFolders : undefined;
    };
    await branch.press('Enter');
    await expect(panel.getByRole('group', { name: 'Planning' }).getByRole('link', { name: 'Major' }))
        .toHaveAttribute('href', '/dashboard/hybridflow/boards/major');
    await expect(full.getByRole('group', { name: 'Planning' }).getByTestId('board-row-major')).toBeVisible();
    await expect.poll(savedExpansion).toEqual([folderId]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(branch).toHaveAttribute('aria-expanded', 'true');
    await expect(row).toBeVisible();

    await branch.click();
    await expect(row).toHaveCount(0);
    await expect.poll(savedExpansion).toEqual([]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(branch).toHaveAttribute('aria-expanded', 'false');

    await branch.click();
    await row.getByRole('link').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Copy board as JSON' })).toBeFocused();
    await page.getByRole('menuitem', { name: 'Move board' }).hover();
    await page.getByRole('menuitem', { name: 'Top level' }).click();
    await expect(panel.getByRole('group', { name: 'Planning' }).getByRole('link')).toHaveCount(0);
    await expect(row.getByRole('link')).toHaveAttribute('href', '/dashboard/hybridflow/boards/major');
});

test('both board lists open background and row actions separately', async ({ page }) => {
    await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({
        json: { folders: [{ id: 'planning', name: 'Planning' }] },
    }));
    await page.goto('hybridflow/boards');
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
    const items = page.getByRole('menu').getByRole('menuitem');
    const boardActions = ['Copy board as JSON', 'Download', 'Rename', 'Move board', 'Delete'];

    for (const list of [page.getByTestId('boards-page'), page.getByTestId('boards-panel')]) {
        const row = list.getByTestId('board-row-major');
        const link = row.getByRole('link');
        const folder = list.getByRole('button', { name: 'Planning', exact: true });
        const { height } = (await list.boundingBox())!;
        await list.click({ button: 'right', position: { x: 8, y: height - 12 } });
        await expect(items).toHaveText(['Paste board', 'Import board', 'Export tasks', 'Create board or folder']);
        const menuFontSize = await items.getByText('Import board').evaluate(element => getComputedStyle(element).fontSize);
        expect(parseFloat(menuFontSize)).toBeGreaterThanOrEqual(14);
        await expect(row.getByRole('button')).toHaveCount(0);
        await link.click({ button: 'right' });
        await expect(items).toHaveText(boardActions);
        await expect(items.first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(items).toHaveCount(0);
        await expect(link).toBeFocused();

        await link.press('Shift+F10');
        await expect(items).toHaveText(boardActions);
        await folder.click({ button: 'right' });
        await expect(items).toHaveText(['New board', 'Paste board', 'Rename', 'Delete']);
        await expect(folder).toHaveAttribute('aria-expanded', 'false');
        await items.filter({ hasText: 'Rename' }).click();
        const rename = page.getByRole('dialog', { name: 'Rename “Planning”' });
        await expect(rename.getByRole('textbox', { name: 'Folder name' })).toHaveValue('Planning');
        await rename.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(rename).toBeHidden();

        await folder.click({ button: 'right' });
        await items.filter({ hasText: 'Delete' }).click();
        const remove = page.getByRole('dialog', { name: 'Delete folder “Planning”?' });
        await remove.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(remove).toHaveCount(0);
        await expect(page).toHaveURL(/\/hybridflow\/boards$/);
    }
});

test('the empty Boards panel can create a folder from its background menu', async ({ page }) => {
    await serveBoard(page, []);
    await page.goto('hybridflow/boards');
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
    const panel = page.getByTestId('boards-panel');
    await expect(panel.getByText('No boards yet.')).toBeVisible();
    await panel.click({ button: 'right', position: { x: 40, y: 100 } });
    await expect(page.getByRole('menuitem', { name: 'Paste board' })).toBeFocused();
    await page.getByRole('menuitem', { name: 'Create board or folder' }).hover();
    await page.getByRole('menuitem', { name: 'New folder' }).click();
    await expect(page.getByRole('dialog', { name: 'New folder' })).toBeVisible();
});

test('creating a board from a collapsed folder opens the board and expands the folder in both lists', async ({ page }) => {
    const folder = { id: 'planning', name: 'Planning' };
    const boards: (typeof board & { folderId?: string })[] = [board];
    await serveBoard(page, boards);
    await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({ json: { folders: [folder] } }));
    await page.route('**/api/hybridflow/boards', route => {
        if (route.request().method() !== 'POST') return route.fallback();
        expect(route.request().postDataJSON()).toEqual({ name: 'Release review', folderId: folder.id });
        const created = { ...board, id: 'release-review', slug: 'release-review', name: 'Release review', folderId: folder.id };
        boards.push(created);
        return route.fulfill({ status: 201, json: { board: created } });
    });

    await page.goto('hybridflow/boards');
    await page.getByTestId('tool-bar-left').getByRole('tab', { name: 'Boards', exact: true }).click();
    const full = page.getByTestId('boards-page');
    const panel = page.getByTestId('boards-panel');
    const branch = full.getByRole('button', { name: 'Planning', exact: true });
    await expect(branch).toHaveAttribute('aria-expanded', 'false');
    await branch.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'New board' }).click();
    const create = page.getByRole('dialog', { name: 'New board in “Planning”' });
    await create.getByRole('textbox', { name: 'Board name' }).fill('Release review');
    await create.getByRole('button', { name: 'Create', exact: true }).click();

    await expect(page).toHaveURL(/\/hybridflow\/boards\/release-review$/);
    await expect(panel.getByRole('group', { name: 'Planning' }).getByRole('link', { name: 'Release review' }))
        .toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('content-canvas')).toBeVisible();
    await page.goBack();
    await expect(full.getByRole('group', { name: 'Planning' }).getByTestId('board-row-release-review')).toBeVisible();
});

test('the board and folder row menus can rename their items', async ({ page }) => {
    const major = { ...board };
    const folder = { id: 'planning', name: 'Planning' };
    await serveBoard(page, [major]);
    await page.route('**/api/hybridflow/folders/boards', route => route.fulfill({ json: { folders: [folder] } }));
    await page.route('**/api/hybridflow/folders/boards/planning', async route => {
        expect(route.request().method()).toBe('PATCH');
        folder.name = route.request().postDataJSON().name;
        return route.fulfill({ json: folder });
    });
    await page.route(`**/api/hybridflow/boards/${major.id}`, async route => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        const { name, slug } = route.request().postDataJSON();
        if (slug === 'taken') return route.fulfill({ status: 409, json: { error: 'board ID is taken' } });
        expect(slug).toBe('release-review');
        major.name = name;
        major.slug = slug;
        major.revision++;
        return route.fulfill({ json: major });
    });

    await page.goto('hybridflow/boards');
    const list = page.getByTestId('boards-page');
    await list.getByTestId('board-row-major').getByRole('link').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename “Major”' });
    const name = rename.getByRole('textbox', { name: 'Board name' });
    const id = rename.getByRole('textbox', { name: 'Board ID' });
    await expect(name).toHaveValue('Major');
    await expect(rename.getByRole('checkbox', { name: 'Generate ID from name' })).toBeChecked();
    await expect(id).toHaveValue('major');
    await expect(id).not.toBeEditable();
    await name.fill('Taken');
    await name.press('Enter');
    await expect(rename.getByRole('alert')).toContainText('board ID is taken');
    await name.fill('Release review');
    await expect(id).toHaveValue('release-review');
    await rename.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(list.getByRole('link', { name: /Release review/ })).toHaveAttribute('href', '/dashboard/hybridflow/boards/release-review');

    await list.getByRole('button', { name: 'Planning', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const folderName = page.getByRole('textbox', { name: 'Folder name' });
    await expect(folderName).toHaveValue('Planning');
    await folderName.fill('Delivery');
    await folderName.press('Enter');
    await expect(list.getByRole('button', { name: 'Delivery', exact: true })).toBeVisible();
});

test.describe('board rows with touch input', () => {
    test.use({ hasTouch: true });

    test('a long press opens actions and a tap opens the board', async ({ page }) => {
        await page.goto('hybridflow/boards');
        const link = page.getByTestId('boards-page').getByTestId('board-row-major').getByRole('link');
        await expect(link).toBeVisible();
        const box = (await link.boundingBox())!;
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
        });
        const download = page.getByRole('menuitem', { name: 'Download' });
        await expect(download).toBeVisible();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(download).toBeVisible();
        await expect(page).toHaveURL(/\/hybridflow\/boards$/);

        await page.keyboard.press('Escape');
        await expect(download).toBeHidden();
        await link.tap();
        await expect(page).toHaveURL(/\/hybridflow\/boards\/major$/);
    });
});
