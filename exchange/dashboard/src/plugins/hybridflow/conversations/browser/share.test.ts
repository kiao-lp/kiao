import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HARNESS_PROTOCOL_VERSION, type BrowserAction, type BrowserCommand } from 'kiao-worker';
import { BrowserShare } from './share';

let hit: HTMLElement | null;

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const left = 20 * Array.from(document.body.querySelectorAll('*')).indexOf(this);
        return DOMRect.fromRect({ x: left, y: 10, width: 20, height: 20 });
    });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true,
        value: (x: number) => hit ?? document.body.querySelectorAll('*')[Math.floor(x / 20)] });
    hit = null;
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'elementFromPoint');
    document.body.replaceChildren();
});

function setup() {
    const sent: BrowserCommand[] = [];
    const browser = new BrowserShare(msg => { sent.push(msg); return true; });
    browser.receive({ type: 'hello', browserSharing: true, socketId: 's', harnesses: [], protocolVersion: HARNESS_PROTOCOL_VERSION,
        maxConcurrentTurns: 3, runningConversations: [] });
    browser.arm('chat');
    const prompt = browser.outgoing({ type: 'prompt', conversationId: 'chat', prompt: 'help' });
    if (prompt.type !== 'prompt' || !prompt.browserShareId) throw new Error('Not shared');
    const ref = { conversationId: 'chat', browserShareId: prompt.browserShareId, turnId: 'turn' };
    let id = 0;
    const act = (command: BrowserAction) => {
        browser.receive({ ...ref, requestId: String(++id), type: 'browser_request', command });
        return browser.snapshot().step!;
    };
    const observe = () => {
        act({ action: 'observe' });
        const reply = sent.at(-1);
        if (reply?.type !== 'browser_reply' || !reply.result) throw new Error('Missing observation');
        return JSON.parse(reply.result).controls;
    };
    return { browser, act, observe, sent, ref };
}

describe('sharing one prompt', () => {
    it('describes only visible named controls and never reads back field contents', () => {
        document.body.innerHTML = `<input aria-label="Query" value="private query"><button aria-pressed="true" aria-label="Preview"></button>
            <input type="password" aria-label="Sign in"><input aria-label="API key">
            <div data-browser-private><button aria-label="Credential"></button></div>
            <span data-browser-private id="confidential"></span><button aria-labelledby="confidential"></button>
            <div hidden><button aria-label="Invisible"></button></div><textarea aria-label="Notes">private notes</textarea>
            <div class="chat-pane"><input aria-label="Send"></div><a href="https://example.com/" aria-label="External"></a>`;
        document.getElementById('confidential')!.innerText = 'private label';
        const { observe, sent } = setup();
        expect(observe()).toMatchObject([
            { name: 'Query', role: 'textbox', editable: true },
            { name: 'Preview', role: 'button', pressed: 'true' },
            { name: 'Notes', role: 'textbox', editable: true },
        ]);
        expect(JSON.stringify(sent)).not.toContain('private');
    });

    it('bounds observations by encoded size even with long or unusual accessible labels', () => {
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
            DOMRect.fromRect({ x: 2, y: 5, width: 15, height: 20 }));
        const buttons = Array.from({ length: 120 }, () => {
            const button = document.createElement('button');
            button.setAttribute('aria-label', '\u0001'.repeat(100));
            return button;
        });
        document.body.append(...buttons);
        Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => buttons.shift() });
        const { act, sent } = setup();
        act({ action: 'observe' });
        const reply = sent.at(-1);
        if (reply?.type !== 'browser_reply' || !reply.result) throw new Error('Missing observation');
        expect(JSON.parse(reply.result).truncated).toBe(true);
        expect(new TextEncoder().encode(reply.result).length).toBeLessThan(64 * 1024);
    });

    it('suspends observation while paused and never runs a cancelled approval', () => {
        document.body.innerHTML = '<button aria-label="Save"></button>';
        const click = vi.spyOn(document.querySelector('button')!, 'click');
        const { browser, act, sent, ref } = setup();
        browser.pause();
        act({ action: 'observe' });
        expect(sent).toHaveLength(0);
        browser.pause();
        expect(sent.at(-1)).toMatchObject({ result: expect.stringContaining('Save') });
        const pending = act({ action: 'click', target: 'c1' });
        browser.receive({ ...ref, type: 'browser_cancel', requestId: pending.request.requestId });
        browser.complete(pending);
        expect(click).not.toHaveBeenCalled();
        expect(browser.snapshot().step).toBeUndefined();
    });

    it('requires fresh references and explicit approval even when a button stays mounted', () => {
        document.body.innerHTML = '<button aria-label="Save"></button>';
        const button = document.querySelector('button')!;
        const click = vi.spyOn(button, 'click');
        const { observe, act, browser, sent } = setup();
        const [{ id }] = observe();
        const [{ id: target }] = observe();
        act({ action: 'click', target: id });
        expect(sent.at(-1)).toMatchObject({ error: expect.stringContaining('changed') });
        const stale = act({ action: 'click', target });
        expect(click).not.toHaveBeenCalled();
        button.setAttribute('aria-label', 'Delete');
        browser.complete(stale);
        expect(click).not.toHaveBeenCalled();
        expect(sent.at(-1)).toMatchObject({ error: expect.stringContaining('changed') });
        const step = act({ action: 'click', target: observe()[0].id });
        browser.complete(step);
        browser.complete(step);
        expect(click).toHaveBeenCalledTimes(1);
    });

    it('preserves a human edit even while paused, and rejects a covered target', () => {
        document.body.innerHTML = '<input aria-label="Find">';
        const input = document.querySelector('input')!;
        const { observe, act, browser, sent } = setup();
        const target = observe()[0].id;
        const step = act({ action: 'type', target, text: 'replacement' });
        browser.pause();
        browser.complete(step);
        expect(input.value).toBe('');
        input.value = 'my draft';
        browser.pause();
        browser.complete(step);
        expect(input.value).toBe('my draft');
        expect(sent.at(-1)).toMatchObject({ error: expect.stringContaining('edited') });
        hit = document.body;
        act({ action: 'point', target });
        expect(sent.at(-1)).toMatchObject({ error: expect.stringContaining('visible') });
    });

    it('fences commands by share, conversation, turn and request and discards late approvals', () => {
        vi.useFakeTimers();
        const { act, browser, sent, ref } = setup();
        const step = act({ action: 'explain', message: 'First' });
        for (const patch of [{ browserShareId: 'old' }, { turnId: 'old' }, { conversationId: 'old' }, { requestId: 'old' }]) {
            browser.receive({ ...ref, requestId: '1', type: 'browser_cancel', ...patch });
            expect(browser.snapshot().step).toBe(step);
        }
        vi.advanceTimersByTime(45_001);
        expect(browser.snapshot().step).toBeUndefined();
        expect(sent.at(-1)).toMatchObject({ error: expect.stringContaining('timed out') });
        browser.complete(step);
        expect(sent).toHaveLength(1);
        const another = act({ action: 'waitForUser', message: 'Click now' });
        browser.stop();
        browser.complete(another);
        expect(sent).toHaveLength(2);
        expect(sent.at(-1)).toMatchObject({ type: 'browser_revoke' });
        expect(browser.snapshot().conversationId).toBeUndefined();
    });

    it('does not share pinned neighbours, automatic turns or a new connection', () => {
        const { browser, ref, act, sent } = setup();
        act({ action: 'waitForUser', message: 'Continue' });
        browser.receive({ ...ref, type: 'done', conversationId: 'other' });
        expect(browser.snapshot().active).toBe(true);
        browser.receive({ ...ref, type: 'stopped' });
        expect(browser.snapshot().active).toBeUndefined();
        browser.arm('chat');
        for (const [conversationId, prompt] of [['other', 'help'], ['chat', '/compact']]) {
            expect(browser.outgoing({ type: 'prompt', conversationId, prompt })).not.toHaveProperty('browserShareId');
        }
        browser.disconnect();
        act({ action: 'observe' });
        expect(sent).toHaveLength(0);
        expect(browser.snapshot()).toEqual({ available: false });
    });

    it('revokes a pending action on a failed spawn even if there is no done frame', () => {
        const { browser, act, sent, ref } = setup();
        act({ action: 'explain', message: 'First step' });
        browser.receive({ type: 'error', ...ref, code: 'spawn_failed', message: 'Could not start.' });
        expect(browser.snapshot()).toEqual({ available: true });
        expect(sent.at(-1)).toMatchObject({ type: 'browser_revoke' });
    });
});
