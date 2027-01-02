import { test, expect, restoreFixture } from '../harness';

test.use({ serviceWorkers: 'block' });

const MAP = 'folder-a/Mindmap.mmap.json';

test.beforeEach(async ({ request }) => { await restoreFixture(request, MAP); });

const viewState = {
    version: 1,
    global: { toolBars: {
        off: [], width: {}, placement: { git: 'left', conversations: 'right' },
        selected: { left: 'git', right: 'conversations' },
    } },
    folders: {}, files: {},
};

test('opens both side columns and leaves Architecture and Criteria × Options Matrix off on first startup', async ({ page }) => {
    await page.route('**/api/files/config/dashboard-view-state*.json', route => route.fulfill({ status: 404 }));
    await page.route('**/api/files/config/dashboard.json', route => route.fulfill({
        status: route.request().method() === 'GET' ? 404 : 204,
    }));

    await page.goto('');
    for (const side of ['left', 'right']) {
        await expect(page.getByTestId(`tool-bar-side-${side}`)).toBeVisible();
        await expect(page.getByTestId(`bar-toggle-${side}`)).toHaveAttribute('aria-pressed', 'true');
    }

    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const item = page.getByRole('menuitem', { name: 'Extensions and Components…', exact: true });
    const icon = item.locator('.anticon-product');
    await expect(icon).toBeVisible();
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
    await item.click();
    const toolbox = page.getByRole('dialog', { name: 'Extensions and Components', exact: true });
    await expect(toolbox.getByText('Extensions and Components', { exact: true })).toBeVisible();
    await expect(toolbox.getByRole('switch', { name: 'Architecture', exact: true })).not.toBeChecked();
    await expect(toolbox.getByRole('switch', { name: 'Criteria × Options Matrix', exact: true })).not.toBeChecked();
});

test('a document renders while the Git and Conversations interfaces are still loading', async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const held = new Set<string>();

    await page.route(/\/(GitPanel|ChatPrompt)(?:\.tsx|-[^/]+\.js)(?:\?.*)?$/, async route => {
        held.add(route.request().url().includes('GitPanel') ? 'git' : 'chat');
        await pending;
        await route.continue();
    });
    await page.route('**/api/files/config/dashboard-view-state.json', route => route.fulfill({
        json: viewState,
    }));

    try {
        await page.goto(MAP, { waitUntil: 'commit' });
        await expect.poll(() => held.size).toBeGreaterThan(0);
        await expect(page.locator('.mindmap-zoom-container')).toBeVisible({ timeout: 15000 });
        await expect(page.getByText('Note A', { exact: true })).toBeVisible();
        expect([...held].sort()).toEqual(['chat', 'git']);
    } finally {
        release();
    }

    await expect(page.locator('.chat-prompt')).toBeVisible();
});

test('configuration and view state start loading independently', async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let viewStateRequested = false;

    await page.route('**/api/files/config/dashboard.json', async route => {
        await pending;
        await route.continue();
    });
    await page.route('**/api/files/config/dashboard-view-state.json', async route => {
        viewStateRequested = true;
        await route.fulfill({ json: viewState });
    });

    try {
        await page.goto(MAP, { waitUntil: 'commit' });
        await expect.poll(() => viewStateRequested).toBe(true);
    } finally {
        release();
    }
    await expect(page.locator('.mindmap-zoom-container')).toBeVisible();
    await expect(page.getByTestId('tool-bar-left').locator('.git-panel')).toBeVisible();
    await expect(page.getByTestId('tool-bar-right').locator('.chat-prompt')).toBeVisible();
});

test('slow panel services do not delay the open document', async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const held = new Set<string>();
    await page.route(/\/api\/files\/(git\/(status|fetch)|hybridflow-runner\/(conversations|options))(?:\?.*)?$/, async route => {
        held.add(route.request().url().includes('/git/') ? 'git' : 'chat');
        await pending;
        await route.continue();
    });
    await page.route('**/api/files/config/dashboard-view-state.json', route => route.fulfill({ json: viewState }));

    try {
        await page.goto(MAP, { waitUntil: 'commit' });
        await expect.poll(() => [...held].sort()).toEqual(['chat', 'git']);
        await expect(page.getByText('Note A', { exact: true })).toBeVisible();
        await expect(page.locator('.chat-prompt')).toBeVisible();
    } finally {
        release();
    }
});

test('a built mindmap does not load unrelated shared editors or diagram engines', async ({ page }) => {
    test.skip(process.env.E2E_BUILT !== '1', 'Exercises the production import map');
    const requested: string[] = [];
    await page.route(/\/runtime\/(mermaid|kit-code-editor|kit-markdown-editor)\.js$/, async route => {
        requested.push(route.request().url());
        await route.abort();
    });

    await page.goto(MAP);
    await expect(page.getByText('Note A', { exact: true })).toBeVisible();
    expect(requested).toEqual([]);
});

test('the built Markdown renderer and export action load their diagram code on demand', async ({ page }) => {
    test.skip(process.env.E2E_BUILT !== '1', 'Exercises production chunks');
    const fetched = new Set<string>();
    page.on('request', request => {
        const path = new URL(request.url()).pathname;
        const chunk = path.match(/^\/dashboard\/assets\/(SvgRenderer|generateKiaoDiagramMarkdown)-[^/]+\.js$/);
        if (chunk) fetched.add(chunk[1]);
    });

    await page.goto('smoke/sample.txt');
    await expect(page.locator('.text-codemirror-editor .cm-content')).toBeVisible();
    expect([...fetched]).toEqual([]);

    await page.goto('smoke/diagram-centering.md');
    await expect(page.locator('.svg-renderer-container svg')).toBeVisible();
    expect([...fetched]).toEqual(['SvgRenderer']);

    const markdown = await page.evaluate(async specifier => {
        const { generateKiaoDiagramMarkdown } = await import(specifier);
        return (await generateKiaoDiagramMarkdown('plain text', { assetFolder: 'assets' })).markdown;
    }, '@kiao-dashboard-core');
    expect(markdown).toBe('plain text');
    expect([...fetched]).toEqual(['SvgRenderer', 'generateKiaoDiagramMarkdown']);
});

test('changing document type keeps the app services initialized', async ({ page }) => {
    let fetches = 0;
    let sockets = 0;
    page.on('websocket', socket => {
        if (socket.url().includes('hybridflow-runner')) sockets++;
    });
    await page.route('**/api/files/git/fetch', async route => {
        fetches++;
        await route.continue();
    });
    await page.route('**/api/files/config/dashboard-view-state.json', route => route.fulfill({ json: viewState }));

    await page.goto(MAP);
    await expect(page.getByText('Note A', { exact: true })).toBeVisible();
    await expect(page.locator('.chat-prompt')).toBeVisible();
    await expect.poll(() => sockets).toBeGreaterThan(0);
    const initial = { fetches, sockets };
    expect(initial).toEqual({ fetches: 1, sockets: 1 });

    await page.locator('[data-testid="tool-bar-side-left"] .ant-tabs-tab [aria-label="File tree"]').click();
    await expect(page.getByTestId('nav-tree')).toBeVisible();
    await page.getByTestId('nav-item-folder-a/note.md').click();
    await expect(page.locator('[data-split-part="preview"] .configured-markdown-container')).toBeVisible();
    await expect(page.locator('.chat-prompt')).toBeVisible();
    expect({ fetches, sockets }).toEqual(initial);

    await page.getByTestId('nav-item-folder-a/Mindmap.mmap.json').click();
    await expect(page.getByText('Note A', { exact: true })).toBeVisible();
    await expect(page.locator('.chat-prompt')).toBeVisible();
    expect({ fetches, sockets }).toEqual(initial);
});
