import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ViewStateProvider, ViewStateReady } from './ViewState-ctx';
import { useFileViewState, useFolderViewState, useGlobalViewState } from './useViewState';
import { SMALL_SCREEN_MAX_WIDTH, SMALL_SCREEN_VIEW_STATE_DOC, VIEW_STATE_DOC, ViewStateFile } from './viewStateModel';
import { WorkerError } from 'kiao-worker';
import { useWorkerClient } from 'src/core/files/service/ui';
import { useFileBrowsingPersistenceContext } from 'src/core/files/core/FileBrowsingPersistence-ctx';

vi.mock('src/core/files/service/ui', () => ({ useWorkerClient: vi.fn() }));
vi.mock('src/core/files/core/FileBrowsingPersistence-ctx', () => ({
    useFileBrowsingPersistenceContext: vi.fn(),
}));

// The provider tells a missing document from a broken backend by the status, so
// the real error type matters here.
const httpError = (status: number) => new WorkerError(`HTTP ${status}`, status, 'x');

const stored = (files: ViewStateFile['files'] = {}, global: ViewStateFile['global'] = {}): ViewStateFile =>
    ({ version: 1, global, folders: {}, files });

const mockClient = (getConfigJson: any, saveConfigJson = vi.fn().mockResolvedValue(undefined)) => {
    vi.mocked(useWorkerClient).mockReturnValue({ getConfigJson, saveConfigJson } as any);
    return { getConfigJson, saveConfigJson };
};

const setCurrentFile = (path: string | null) => {
    vi.mocked(useFileBrowsingPersistenceContext).mockReturnValue({
        currentFile: path ? { path, isDirectory: false, size: 0, lastModified: 0 } : null,
        currentPath: '',
    } as any);
};

const Panes = () => {
    const [panes, setPanes] = useFileViewState('markdown', { showPreview: true, syncScroll: true });
    return (
        <div>
            <span data-testid="preview">{String(panes.showPreview)}</span>
            <span data-testid="sync">{String(panes.syncScroll)}</span>
            <button onClick={() => setPanes({ showPreview: false })}>hide</button>
        </div>
    );
};

const Theme = () => {
    const [theme, setTheme] = useGlobalViewState('theme', 'dark');
    return <button data-testid="theme" onClick={() => setTheme('pro-light')}>{theme}</button>;
};

const renderApp = (ui: React.ReactNode) => render(<ViewStateProvider>{ui}</ViewStateProvider>);

const setViewportWidth = (width: number) =>
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });

const resize = (width: number) => act(() => {
    setViewportWidth(width);
    window.dispatchEvent(new Event('resize'));
});

describe('ViewStateProvider', () => {
    it('lets independent initializers run while panes wait for their stored state', async () => {
        let finish!: (value: ViewStateFile) => void;
        mockClient(vi.fn(() => new Promise(resolve => { finish = resolve; })));
        const initialize = vi.fn();
        const Independent = () => {
            React.useEffect(initialize, []);
            return null;
        };
        render(<ViewStateProvider waitForLoad={false}>
            <Independent />
            <ViewStateReady><Panes /></ViewStateReady>
        </ViewStateProvider>);

        expect(initialize).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('preview')).toBeNull();
        await act(async () => { finish(stored({ 'units/abc/cadre.md': { markdown: { showPreview: false } } })); });
        expect(screen.getByTestId('preview')).toHaveTextContent('false');
    });

    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        setCurrentFile('units/abc/cadre.md');
        setViewportWidth(1440);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    // Panes must mount already correct; painting the default first is the flicker
    // this whole mechanism exists to avoid.
    it('seeds a pane from the stored scope without rendering the default first', async () => {
        mockClient(vi.fn().mockResolvedValue(stored({ 'units/abc/cadre.md': { markdown: { showPreview: false } } })));

        renderApp(<Panes />);

        await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('false'));
        // A key the stored scope does not carry keeps its default.
        expect(screen.getByTestId('sync')).toHaveTextContent('true');
    });

    it('falls back to the defaults for a file it has never seen', async () => {
        mockClient(vi.fn().mockResolvedValue(stored()));
        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('true'));
    });

    it('seeds the document with defaults when it does not exist yet', async () => {
        const notFound = vi.fn().mockRejectedValue(httpError(404));
        const { saveConfigJson } = mockClient(notFound);

        renderApp(<Panes />);

        await waitFor(() => expect(saveConfigJson).toHaveBeenCalledWith(VIEW_STATE_DOC, expect.objectContaining({ files: {} })));
        expect(screen.getByTestId('preview')).toHaveTextContent('true');
    });

    // Writing back a document we failed to read would replace real state with defaults.
    it('never writes when the document could not be read', async () => {
        const broken = vi.fn().mockRejectedValue(httpError(500));
        const { saveConfigJson } = mockClient(broken);

        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toBeInTheDocument());

        act(() => { screen.getByText('hide').click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        expect(saveConfigJson).not.toHaveBeenCalled();
        // The toggle still works in memory; only persistence is off.
        expect(screen.getByTestId('preview')).toHaveTextContent('false');
    });

    it('debounces a change and writes it under the file path', async () => {
        const getConfigJson = vi.fn().mockResolvedValue(stored());
        const { saveConfigJson } = mockClient(getConfigJson);

        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toBeInTheDocument());

        act(() => { screen.getByText('hide').click(); });
        expect(saveConfigJson).not.toHaveBeenCalled();

        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

        expect(saveConfigJson).toHaveBeenCalledTimes(1);
        const written = saveConfigJson.mock.calls[0][1] as ViewStateFile;
        expect(written.files['units/abc/cadre.md'].markdown).toEqual({ showPreview: false, syncScroll: true });
    });

    it('does not write when nothing actually changed', async () => {
        const { saveConfigJson } = mockClient(
            vi.fn().mockResolvedValue(stored({ 'units/abc/cadre.md': { markdown: { showPreview: false, syncScroll: true } } })));

        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('false'));

        act(() => { screen.getByText('hide').click(); });  // already hidden
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

        expect(saveConfigJson).not.toHaveBeenCalled();
    });

    // Another tab may have written since we loaded; a blind PUT would drop its work.
    it('re-reads and keeps another tab\'s entry when saving', async () => {
        const getConfigJson = vi.fn()
            .mockResolvedValueOnce(stored())
            .mockResolvedValueOnce(stored({ 'other.md': { at: 1, markdown: { showPreview: false } } }));
        const { saveConfigJson } = mockClient(getConfigJson);

        const { rerender } = renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toBeInTheDocument());

        act(() => { screen.getByText('hide').click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

        const written = saveConfigJson.mock.calls[0][1] as ViewStateFile;
        expect(written.files['other.md']).toEqual({ at: 1, markdown: { showPreview: false } });
        expect(written.files['units/abc/cadre.md'].markdown).toMatchObject({ showPreview: false });
        setCurrentFile('other.md');
        rerender(<ViewStateProvider><Panes /></ViewStateProvider>);
        expect(screen.getByTestId('preview')).toHaveTextContent('false');
    });

    it('remembers an app-wide preference outside any file', async () => {
        const { saveConfigJson } = mockClient(vi.fn().mockResolvedValue(stored({}, { theme: 'pro-light' })));

        renderApp(<Theme />);

        await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('pro-light'));
        expect(saveConfigJson).not.toHaveBeenCalled();
    });

    it('omits saved per-document toolbar and scroll scopes when writing another preference', async () => {
        const global = { toolBars: { placement: { git: 'right' }, selected: { right: 'git' } } };
        const { saveConfigJson } = mockClient(vi.fn().mockResolvedValue(stored({
            'units/abc/cadre.md': { at: 1, toolBars: { placement: { git: 'left' } }, scroll: { top: 100 }, markdown: { showPreview: false } },
            'other.md': { at: 2, toolBars: { selected: { center: 'git' } }, scroll: { top: 200 } },
        }, global)));

        renderApp(<Theme />);
        await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('dark'));
        act(() => { screen.getByTestId('theme').click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

        const written = saveConfigJson.mock.calls[0][1] as ViewStateFile;
        expect(written.global).toEqual({ ...global, theme: 'pro-light' });
        expect(written.files).toEqual({ 'units/abc/cadre.md': { at: 1, markdown: { showPreview: false } } });
    });

    // The same store is browsed from a phone and from a desktop, and what is stored here is the
    // layout itself. One document would have the phone's single column closing the desktop's panes.
    it('reads and writes a document of its own on a small screen', async () => {
        setViewportWidth(390);
        const getConfigJson = vi.fn().mockResolvedValue(stored());
        const { saveConfigJson } = mockClient(getConfigJson);

        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toBeInTheDocument());

        expect(getConfigJson).toHaveBeenCalledWith(SMALL_SCREEN_VIEW_STATE_DOC);
        expect(getConfigJson).not.toHaveBeenCalledWith(VIEW_STATE_DOC);

        act(() => { screen.getByText('hide').click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });

        expect(saveConfigJson).toHaveBeenCalledWith(SMALL_SCREEN_VIEW_STATE_DOC, expect.anything());
    });

    it('keeps the desktop document for a roomy viewport', async () => {
        const getConfigJson = vi.fn().mockResolvedValue(stored());
        mockClient(getConfigJson);

        renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toBeInTheDocument());

        expect(getConfigJson).toHaveBeenCalledWith(VIEW_STATE_DOC);
    });

    it('switches all scopes at the breakpoint, keeps the editor mounted and saves to each original document', async () => {
        const compact = stored({ 'units/abc/cadre.md': { markdown: { showPreview: true, syncScroll: false } } }, { theme: 'compact' });
        compact.folders.units = { browser: { mode: 'grid' } };
        const getConfigJson = vi.fn(async (name: string) => name === VIEW_STATE_DOC ? stored() : compact);
        const { saveConfigJson } = mockClient(getConfigJson);
        const Folder = () => {
            const [view] = useFolderViewState('units', 'browser', { mode: 'details' });
            return <span>{view.mode}</span>;
        };
        renderApp(<><input aria-label="Draft" defaultValue="draft" /><Theme /><Panes /><Folder /></>);
        const draft = await screen.findByLabelText('Draft');
        expect(screen.getByText('details')).toBeVisible();

        resize(SMALL_SCREEN_MAX_WIDTH + 1);
        expect(getConfigJson).toHaveBeenCalledTimes(1);
        act(() => screen.getByText('hide').click());
        resize(SMALL_SCREEN_MAX_WIDTH);
        await screen.findByText('compact');
        expect(screen.getByText('grid')).toBeVisible();
        expect(screen.getByTestId('preview')).toHaveTextContent('true');
        expect(screen.getByTestId('sync')).toHaveTextContent('false');
        expect(screen.getByLabelText('Draft')).toBe(draft);
        await waitFor(() => expect(saveConfigJson).toHaveBeenCalledWith(VIEW_STATE_DOC, expect.objectContaining({
            files: { 'units/abc/cadre.md': expect.objectContaining({ markdown: { showPreview: false, syncScroll: true } }) },
        })));

        act(() => screen.getByTestId('theme').click());
        resize(SMALL_SCREEN_MAX_WIDTH + 1);
        await screen.findByText('dark');
        expect(screen.getByText('details')).toBeVisible();
        expect(screen.getByTestId('preview')).toHaveTextContent('false');
        await waitFor(() => expect(saveConfigJson).toHaveBeenCalledWith(SMALL_SCREEN_VIEW_STATE_DOC, expect.objectContaining({
            global: { theme: 'pro-light' }, files: compact.files,
        })));
        resize(960);
        await screen.findByText('pro-light');
    });

    it('keeps the wide layout if the window is widened again while the small document loads', async () => {
        let finish!: (value: ViewStateFile) => void;
        mockClient(vi.fn((name: string) => name === VIEW_STATE_DOC
            ? Promise.resolve(stored({}, { theme: 'wide' }))
            : new Promise(resolve => { finish = resolve; })));
        renderApp(<Theme />);
        await screen.findByText('wide');
        resize(500);
        expect(screen.getByText('wide')).toBeVisible();
        resize(1500);
        await act(async () => finish(stored({}, { theme: 'compact' })));
        expect(screen.getByText('wide')).toBeVisible();
    });

    it('keeps later edits when returning to a document with a save in flight', async () => {
        const docs = {
            [VIEW_STATE_DOC]: stored(),
            [SMALL_SCREEN_VIEW_STATE_DOC]: stored({}, { theme: 'compact' }),
        };
        let wideReads = 0;
        let release!: () => void;
        const get = vi.fn(async (name: keyof typeof docs) => {
            if (name === VIEW_STATE_DOC && ++wideReads === 2) await new Promise<void>(resolve => { release = resolve; });
            return docs[name];
        });
        mockClient(get, vi.fn(async (name: keyof typeof docs, value: ViewStateFile) => { docs[name] = value; }));
        renderApp(<><Panes /><Theme /></>);
        await screen.findByText('dark');
        act(() => screen.getByText('hide').click());
        resize(960);
        await screen.findByText('compact');
        resize(1440);
        await screen.findByText('dark');
        act(() => screen.getByTestId('theme').click());
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
        expect(wideReads).toBe(2);
        await act(async () => release());
        await waitFor(() => expect(docs[VIEW_STATE_DOC].global.theme).toBe('pro-light'));
        expect(docs[VIEW_STATE_DOC].files['units/abc/cadre.md'].markdown).toMatchObject({ showPreview: false });
        expect(docs[SMALL_SCREEN_VIEW_STATE_DOC]).toEqual(stored({}, { theme: 'compact' }));
    });

    // Navigating between two files the same plugin handles does not remount it.
    it('re-seeds when the open file changes under a mounted view', async () => {
        mockClient(vi.fn().mockResolvedValue(stored({
            'units/abc/cadre.md': { markdown: { showPreview: false } },
            'units/abc/other.md': { markdown: { showPreview: true } },
        })));

        const { rerender } = renderApp(<Panes />);
        await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('false'));

        setCurrentFile('units/abc/other.md');
        rerender(<ViewStateProvider><Panes /></ViewStateProvider>);

        await waitFor(() => expect(screen.getByTestId('preview')).toHaveTextContent('true'));
    });
});
