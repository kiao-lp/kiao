import { test, expect, flushViewState, resetViewState } from '../harness';
import { openFixtureChat } from '../conversationAgents';
import { HARNESS_PROTOCOL_VERSION, type HarnessTranscriptMessage } from '../../../reference/kiao-worker/src/harness-types';

test('conversation details follow the recorded Codex instructions across sends and reloads', async ({ page }, testInfo) => {
    await resetViewState();
    const at = '2026-12-01T10:00:00Z';
    const persona = 'You develop KIAO.';
    const recorded = [
        persona, '# KIAO Developer guidance\nCheck Dashboard.', '# Developer guidance\nCheck the design.',
        'Use this published skill catalogue.',
        ...Array.from({ length: 140 }, (_, i) => `Skill example-${i}: /packages/${'a'.repeat(80)}/skills/example-${i}/SKILL.md\n`),
        'Dernière consigne 🧭\n',
    ].join('\n\n');
    const defaults = { harness: 'codex', model: 'codex-model', folder: 'works', effort: 'medium',
        permissionMode: 'bypassPermissions', thinking: true };
    const conversation = {
        ...defaults, id: 'conv-instructions', title: 'Inspect instructions', running: false, archived: false,
        pinned: false, createdAt: at, updatedAt: at, messageCount: 0,
        agentVersion: { agentId: 'developer', name: 'KIAO Developer', harness: defaults.harness, model: defaults.model,
            version: '1.0.0', commit: 'a'.repeat(40), publishedAt: at, instructions: persona },
    };
    const messages: HarnessTranscriptMessage[] = [];
    const mode = { value: defaults.permissionMode, label: 'Bypass permissions' };
    const agent = conversation.agentVersion;
    await page.route('**/api/agentic/agents', route => route.fulfill({ json: {
        agents: [{ id: agent.agentId, name: agent.name, harnesses: ['codex'], published: agent }],
    } }));
    await page.route('**/hybridflow-runner/options', route => route.fulfill({ json: {
        models: [], efforts: [], permissionModes: [mode], defaultHarness: defaults.harness,
        harnesses: [{ value: defaults.harness, label: 'Codex', models: [{ value: defaults.model, label: 'Codex model' }],
            efforts: [{ value: defaults.effort, label: 'Medium' }], permissionModes: [mode] }],
    } }));
    await page.route('**/hybridflow-runner/conversations?archived=true', route => route.fulfill({ json: [conversation] }));
    await page.route(`**/hybridflow-runner/conversations/${conversation.id}`, route => route.fulfill({
        json: { ...conversation, messages },
    }));
    await page.routeWebSocket('**/api/ws/hybridflow-runner', socket => {
        socket.send(JSON.stringify({
            type: 'hello', protocolVersion: HARNESS_PROTOCOL_VERSION, socketId: 'test',
            harnesses: [defaults.harness], runningConversations: [], maxConcurrentTurns: 1, chainRuns: [],
        }));
        socket.onMessage(raw => {
            const frame = JSON.parse(raw.toString());
            if (frame.type !== 'prompt') return;
            const turnId = messages.length ? 'resumed' : 'first';
            const turn = { conversationId: conversation.id, turnId };
            messages.push(
                { id: `${turnId}-prompt`, turnId, role: 'user', at, text: frame.prompt, composedPrompt: frame.prompt,
                    systemPrompt: 'Saved briefing', instructions: turnId === 'first' ? recorded : undefined,
                    truncated: turnId === 'first', instructionsComplete: turnId === 'first' },
                { id: `${turnId}-reply`, turnId, role: 'assistant', at, text: 'Done' },
            );
            conversation.messageCount = messages.length;
            socket.send(JSON.stringify({ type: 'start', ...turn, ...defaults, startedAt: Date.parse(at) }));
            socket.send(JSON.stringify({ type: 'done', ...turn, exitCode: 0 }));
        });
    });

    try {
        await openFixtureChat(page, defaults.folder);
        await page.locator('.chat-conversation-select').click();
        await page.locator('.chat-conversation-popup').getByText(conversation.title, { exact: true }).click();
        const details = page.getByTestId('conversation-details');
        const summary = details.locator('summary');
        const section = details.locator('section').filter({ hasText: 'Standing instructions' });
        const text = section.getByRole('paragraph');
        const send = async (prompt: string) => {
            await page.getByRole('textbox', { name: 'Message for the agent' }).fill(prompt);
            await page.getByRole('button', { name: 'Send', exact: true }).click();
        };
        await summary.press('Enter');
        await expect(section).toContainText('Agent persona before the first turn');
        await expect(text).toHaveText(persona);
        await send('Review the code');
        await expect(section).toContainText('Recorded by the worker for the latest turn');
        await expect(section).not.toContainText('shortened');
        await expect(details.getByText('Saved input')).toBeVisible();
        expect(await text.textContent()).toBe(recorded);

        const splitter = (await page.getByTestId('split-resize-right').boundingBox())!;
        const x = splitter.x + splitter.width / 2;
        const y = splitter.y + splitter.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (await page.locator('.chat-column').boundingBox())!.width - 280, y);
        await page.mouse.up();
        await section.evaluate(el => el.scrollIntoView({ block: 'start' }));
        expect((await details.boundingBox())!.width).toBeLessThan(300);
        for (const element of [details, section, text]) {
            expect(await element.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        expect(await text.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath('standing-instructions-narrow.png') });
        await text.press('End');
        await expect.poll(() => text.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
        await summary.press('Enter');
        await expect(section).toBeHidden();
        await flushViewState(page);
        await page.reload();
        await summary.press('Enter');
        await expect.poll(() => text.textContent()).toBe(recorded);
        await send('Resume the review');
        await expect(section).toContainText('No standing instructions recorded for the latest turn');
        await expect(text).toHaveCount(0);
        await expect(section).not.toContainText('Saved briefing');
        await expect(details.getByText('Saved input')).toHaveCount(0);
        await expect(section).not.toContainText('Resume the review');
    } finally {
        await flushViewState(page);
        await resetViewState();
    }
});
