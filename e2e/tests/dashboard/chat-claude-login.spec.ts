import { test, expect, resetViewState, flushViewState } from '../harness';

test('Claude explains a failed quota refresh and signs in from Usage', async ({ page }) => {
    await resetViewState();
    let signedIn = false;
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        harnesses: [{ value: 'claude', label: 'Claude', supportsUsage: true, models: [], efforts: [], permissionModes: [],
            login: { methods: ['code'], enabled: true, hostCommand: 'claude auth login' },
        }],
    } }));
    await page.route('**/hybridflow-runner/usage?harness=claude', route => signedIn
        ? route.fulfill({ json: { windows: [{ windowMinutes: 300, percentUsed: 17, resetAtEpochSeconds: 0 }] } })
        : route.fulfill({ status: 503, headers: { 'X-Request-Id': 'usage-test' },
            json: { error: 'Sign in from Usage, then refresh.' } }));
    const authorize = 'https://claude.ai/oauth/authorize?example-short-id';
    await page.route('**/hybridflow-runner/auth/login/start', route => route.fulfill({ json: { ok: true, url: authorize } }));
    await page.route('**/hybridflow-runner/auth/login/code', route => {
        signedIn = route.request().postDataJSON().code === 'code#state';
        return route.fulfill({ json: { ok: signedIn } });
    });
    try {
        await page.goto('works');
        await expect(page.getByTestId('tool-bar-center')).toBeVisible();
        if (!await page.getByTestId('tool-bar-side-right').count()) {
            await page.getByTestId('bar-toggle-right').click();
        }
        await page.getByRole('tab', { name: 'Usage', exact: true }).click();
        const claude = page.getByRole('region', { name: 'Claude', exact: true });
        await claude.getByRole('button', { name: 'Refresh usage for Claude' }).click();
        await expect(claude.getByRole('status')).toContainText('Sign in from Usage, then refresh.');
        await expect(claude.getByText('usage-test')).toBeVisible();
        await claude.evaluate(el => { el.style.maxWidth = '220px'; });
        expect(await claude.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

        const login = claude.getByRole('button', { name: 'Log in to Claude' });
        await expect(login).toHaveAttribute('aria-label', 'Log in to Claude');
        await expect(login).not.toHaveAttribute('title');
        await login.click();
        const dialog = page.getByRole('dialog', { name: 'Sign in to Claude Code' });
        await expect(dialog.getByRole('link', { name: 'Open the authorisation page' })).toHaveAttribute('href', authorize);
        await dialog.getByRole('textbox', { name: 'Authorisation code' }).fill('code#state');
        await dialog.getByRole('button', { name: 'Validate' }).click();
        await expect(dialog).not.toBeVisible();
        await expect(claude.getByText('17%')).toBeVisible();
        await expect(claude.getByText('usage-test')).toHaveCount(0);
    } finally {
        await page.keyboard.press('Escape');
        await flushViewState(page);
        await resetViewState();
    }
});

test('Claude sign-in survives tab return and a harness configuration refresh', async ({ page, context }) => {
    await resetViewState();
    let signedIn = false;
    let optionsReads = 0;
    let authReads = 0;
    let starts = 0;
    let cancels = 0;
    let submittedCode = '';
    let releaseOptions: (() => void) | undefined;
    let optionsWait: Promise<void> | undefined;
    const options = {
        models: [], efforts: [], permissionModes: [], defaultHarness: 'claude',
        harnesses: [{ value: 'claude', label: 'Claude',
            models: [{ value: 'haiku', label: 'Haiku' }],
            efforts: [{ value: 'low', label: 'Low' }],
            permissionModes: [{ value: 'manual', label: 'Manual' }],
        }],
    };
    // The CLI boundary is a fixture; no host credentials are read or changed.
    await page.route('**/hybridflow-runner/options', async route => {
        optionsReads++;
        await optionsWait;
        await route.fulfill({ json: options });
    });
    await page.route('**/hybridflow-runner/auth/status', route => {
        authReads++;
        return route.fulfill({ json: { loggedIn: signedIn, loginEnabled: true } });
    });
    await page.route('**/hybridflow-runner/auth/login/start', route => {
        starts++;
        return route.fulfill({ json: { ok: true, url: 'https://auth.example.com/authorize' } });
    });
    await page.route('**/hybridflow-runner/auth/login/cancel', route => {
        cancels++;
        return route.fulfill({ json: { ok: true } });
    });
    await page.route('**/hybridflow-runner/auth/login/code', route => {
        submittedCode = route.request().postDataJSON().code;
        signedIn = true;
        return route.fulfill({ json: { ok: true } });
    });
    await context.route('https://auth.example.com/authorize', route => route.fulfill({
        contentType: 'text/html', body: '<p>Approval code: code#state</p>',
    }));
    await page.route('**/hybridflow-runner/conversations', route => route.fulfill({ json: [] }));

    try {
        await page.goto('works');
        await expect(page.getByTestId('tool-bar-center')).toBeVisible();
        if (!await page.getByTestId('tool-bar-side-right').count()) {
            await page.getByTestId('bar-toggle-right').click();
        }
        await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
        await page.locator('.chat-login-banner').getByRole('button', { name: /Sign in/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Sign in to Claude Code' });
        const input = dialog.getByPlaceholder('Paste the code here');
        await input.fill('code#state');
        const reads = { options: optionsReads, auth: authReads };

        const approvalPage = page.waitForEvent('popup');
        await dialog.getByRole('link', { name: 'Open the authorisation page' }).click();
        const approval = await approvalPage;
        await expect(approval.getByText('Approval code: code#state')).toBeVisible();
        // Headless tabs may stay visible; dispatch both browser visibility states explicitly.
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await approval.close();
        await page.bringToFront();
        await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
        await expect(input).toBeVisible();
        await expect(input).toHaveValue('code#state');
        expect({ options: optionsReads, auth: authReads }).toEqual(reads);

        optionsWait = new Promise(resolve => { releaseOptions = resolve; });
        const reloading = page.waitForRequest('**/hybridflow-runner/options');
        await page.evaluate(() => window.dispatchEvent(new Event('kiao:toolbox-changed')));
        await reloading;
        await expect(input).toBeVisible();
        await expect(input).toHaveValue('code#state');
        const reloaded = page.waitForResponse('**/hybridflow-runner/options');
        releaseOptions!();
        await reloaded;
        await expect(input).toHaveValue('code#state');

        await dialog.getByRole('button', { name: 'Validate' }).click();
        await expect(dialog).not.toBeVisible();
        await expect(page.locator('.chat-login-banner')).toHaveCount(0);
        expect(submittedCode).toBe('code#state');
        expect(starts).toBe(1);
        expect(cancels).toBe(0);
    } finally {
        releaseOptions?.();
        await page.keyboard.press('Escape');
        await flushViewState(page);
        await resetViewState();
    }
});
