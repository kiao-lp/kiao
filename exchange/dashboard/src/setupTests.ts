import '@testing-library/jest-dom/vitest';
import './markdownDiagrams';
import { act } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, vi } from 'vitest';
import ConfigProvider from 'antd/lib/config-provider';
import message, { actWrapper } from 'antd/lib/message';

// Mock only antd's runtime styles: keep the real controls, refs, portals and events.
import 'antd/lib/theme/context';
vi.mock('antd/lib/theme/context', async importOriginal => {
    const actual = await importOriginal<typeof import('antd/lib/theme/context')>();
    Object.assign(actual.defaultConfig, { zeroRuntime: true });
    return actual;
});

if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
}
if (typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
}

// Static messages own a React root outside Testing Library's mounted trees.
// jsdom has no CSS animations, including in that root.
ConfigProvider.config({
    holderRender: children => createElement(ConfigProvider, {
        theme: { token: { motion: false }, zeroRuntime: true },
    }, children),
});
let messageUsed = false;
actWrapper(update => {
    messageUsed = true;
    act(update);
});
afterEach(async () => {
    if (messageUsed) {
        await act(async () => { message.destroy(); });
        messageUsed = false;
    }
});

afterAll(async () => {
    vi.useRealTimers();
    await act(async () => {
        for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
    });
});
