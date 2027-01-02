import { expect, type APIRequestContext, type Page, workerApi } from './harness';

export const removeTestAgent = async (request: APIRequestContext, id: string) => {
    const url = `${workerApi()}/agentic-resources-api/agents/${id}`;
    const status = await request.get(`${url}/deletion`);
    if (status.status() === 404) return;
    expect(status.ok(), await status.text()).toBe(true);
    const { confirmation } = await status.json();
    const removed = await request.delete(`${url}?confirmation=${encodeURIComponent(confirmation)}`);
    expect(removed.ok(), await removed.text()).toBe(true);
};

export const publishTestAgent = async (
    request: APIRequestContext,
    definition: { name: string; harness: string; instructions?: string },
    skill?: string,
): Promise<{ id: string; name: string; published: { commit: string; version: string } }> => {
    const endpoint = `${workerApi()}/agentic-resources-api/agents`;
    const { harness, ...draft } = definition;
    const created = await request.post(endpoint, { data: { ...draft, harnesses: [harness] } });
    expect(created.ok(), await created.text()).toBe(true);
    const { id } = await created.json();
    try {
        if (skill) {
            const linked = await request.put(`${endpoint}/${id}/skills/${encodeURIComponent(skill)}`);
            expect(linked.ok(), await linked.text()).toBe(true);
        }
        const published = await request.post(`${endpoint}/${id}/publish`, { data: {} });
        expect(published.ok(), await published.text()).toBe(true);
        return published.json();
    } catch (error) {
        await removeTestAgent(request, id);
        throw error;
    }
};

export const chooseConversationAgent = async (page: Page, agentName: string, column?: string, effort = 'Low') => {
    await page.getByRole('button', { name: 'New conversation', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New conversation' });
    const row = dialog.getByRole('row').filter({ has: page.getByRole('rowheader', { name: agentName, exact: true }) });
    const button = column ? row.getByRole('button', { name: `${agentName} · ${column} · ${effort} effort`, exact: true })
        : row.getByRole('button').first();
    await button.click();
};

export const openFixtureChat = async (page: Page, folder: string) => {
    await page.route(/\/hybridflow-runner\/auth\/status(?:\?.*)?$/, route => route.fulfill({ json: { loggedIn: true } }));
    const optionsReady = page.waitForResponse(response => response.url().endsWith('/hybridflow-runner/options') && response.ok());
    await page.goto(folder);
    await expect(page.getByTestId('tool-bar-center')).toBeVisible();
    if (await page.getByTestId('tool-bar-side-right').count() === 0) await page.getByTestId('bar-toggle-right').click();
    await page.getByRole('tab', { name: 'Conversations', exact: true }).click();
    await optionsReady;
};
