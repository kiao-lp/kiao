import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WorkerError } from 'kiao-worker';

const clipboard = vi.hoisted(() => ({ setClipboard: vi.fn().mockResolvedValue(undefined) }));
const message = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn() }));

vi.mock('../../ui-foundation/clipboard/clipboard', () => clipboard);
vi.mock('../../ui-foundation/feedback/message', () => ({ message }));

import { buildFileBrowserContextMenu } from './fileBrowserContextMenu';
import { ContextMenuContext, ContextMenuItemDescriptor } from '../context-menu/ContextMenuRegistry';
import { isReadableAsText } from '../service/textFiles';

const deps = (): any => ({
    nav: {},
    workerClient: {},
    clipboard: {},
    selection: {},
    startRename: vi.fn(),
    duplicateFiles: vi.fn(),
    requestDelete: vi.fn(),
    handleDownload: vi.fn(),
    handleReplace: vi.fn(),
    reindexFiles: vi.fn(),
    refreshFileList: vi.fn(),
    isTextFile: isReadableAsText,
    openSecondary: vi.fn(),
});

const ctxOf = (paths: string[]): ContextMenuContext => ({
    paths,
    pointedPath: paths[0] ?? null,
    pointedFile: paths[0] ? { path: paths[0], isDirectory: false } : null,
    currentPath: '',
    isEmptyArea: false,
});

describe('Create ZIP', () => {
    const folder = (path: string) => ({
        ...ctxOf([path]), pointedFile: { path, isDirectory: true }, currentPath: 'elsewhere',
    });
    const setup = () => {
        const createZip = vi.fn();
        const refreshFileList = vi.fn();
        const action = buildFileBrowserContextMenu({ ...deps(), workerClient: { createZip }, refreshFileList })
            .find(entry => entry.id === 'create-zip')!;
        return { action, createZip, refreshFileList };
    };

    beforeEach(() => { vi.clearAllMocks(); });

    it('only offers the command on a single folder below the DCMS root', () => {
        const { action } = setup();
        expect(action.enabledWhen!(folder('docs/a.b'))).toBe(true);
        expect(action.enabledWhen!(folder(''))).toBe(false);
        expect(action.enabledWhen!(ctxOf(['a.txt']))).toBe(false);
        expect(action.enabledWhen!({ ...folder('a'), paths: ['a', 'b'] })).toBe(false);
        expect(action.enabledWhen!({ ...ctxOf([]), isEmptyArea: true })).toBe(false);
    });

    it('uses the pointed folder once, refreshes and reports the actual archive name', async () => {
        const { action, createZip, refreshFileList } = setup();
        createZip.mockResolvedValue({ path: 'docs/a (copy).zip' });
        const ctx = folder('docs/a');
        await Promise.all([action.execute!(ctx), action.execute!(ctx)]);
        expect(createZip).toHaveBeenCalledExactlyOnceWith('docs/a');
        expect(refreshFileList).toHaveBeenCalledOnce();
        expect(message.loading).toHaveBeenCalledOnce();
        expect(message.success).toHaveBeenCalledWith(expect.objectContaining({
            key: message.loading.mock.calls[0][0].key, content: 'Created /docs/a (copy).zip',
        }));
    });

    it.each([[404, /Refresh/], [409, /Rename/], [500, /Could not create/]] as const)(
        'reports a %i failure and allows retry', async (status, explanation) => {
            const log = vi.spyOn(console, 'error').mockImplementation(() => {});
            try {
                const { action, createZip, refreshFileList } = setup();
                createZip.mockRejectedValueOnce(new WorkerError('failed', status, ''))
                    .mockResolvedValueOnce({ path: 'docs.zip' });
                await action.execute!(folder('docs'));
                expect(message.error).toHaveBeenCalledWith({
                    key: message.loading.mock.calls[0][0].key, content: expect.stringMatching(explanation),
                });
                expect(refreshFileList).not.toHaveBeenCalled();
                await action.execute!(folder('docs'));
                expect(refreshFileList).toHaveBeenCalledOnce();
            } finally {
                log.mockRestore();
            }
        },
    );
});

/** The "Copy as..." submenu and one of its entries. */
const copyChild = (id: string): ContextMenuItemDescriptor => {
    const parent = buildFileBrowserContextMenu(deps()).find(i => i.id === 'copy-as')!;
    return parent.children!.find(child => child.id === id)!;
};

describe('copy-as submenu', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('groups the copy formats under "Copy as...", leaving the plain Copy outside', () => {
        const items = buildFileBrowserContextMenu(deps());
        const parent = items.find(i => i.id === 'copy-as')!;

        expect(parent.label).toBe('Copy as...');
        expect(parent.children!.map(child => child.id)).toEqual([
            'copy-text-files',
            'copy-markdown-link',
            'copy-dcms-link',
            'copy-absolute-path',
        ]);
        expect(items.find(i => i.id === 'copy')).toBeDefined();
    });

    it('labels the command and copies a DCMS link', async () => {
        const action = copyChild('copy-dcms-link');
        expect(action.label).toBe('Copy DCMS link');
        await action.execute!(ctxOf(['units/abc/cadre.md']));

        expect(clipboard.setClipboard).toHaveBeenCalledWith('/units/abc/cadre.md');
        expect(message.success).toHaveBeenCalledWith('DCMS link copied!');
    });

    it('copies one DCMS link per line for a multi-selection', async () => {
        await copyChild('copy-dcms-link').execute!(ctxOf(['units/abc/cadre.md', 'docs/note.md']));

        expect(clipboard.setClipboard).toHaveBeenCalledWith('/units/abc/cadre.md\n/docs/note.md');
        expect(message.success).toHaveBeenCalledWith('2 DCMS links copied!');
    });

    it('preserves a selection already expressed as a DCMS link', async () => {
        await copyChild('copy-dcms-link').execute!(ctxOf(['/units/abc/cadre.md']));

        expect(clipboard.setClipboard).toHaveBeenCalledWith('/units/abc/cadre.md');
    });

    it('copies a markdown link of the file, name over its link', async () => {
        await copyChild('copy-markdown-link').execute!(ctxOf(['units/abc/cadre.md']));

        expect(clipboard.setClipboard).toHaveBeenCalledWith('[cadre.md](/units/abc/cadre.md)');
    });

    it('runs the links of a multi-selection along one line', async () => {
        await copyChild('copy-markdown-link').execute!(ctxOf(['units/abc/cadre.md', 'docs/note.md']));

        expect(clipboard.setClipboard)
            .toHaveBeenCalledWith('[cadre.md](/units/abc/cadre.md) [note.md](/docs/note.md)');
    });
});

describe('text files clipboard menu', () => {
    const item = (id: string, overrides: object = {}) =>
        buildFileBrowserContextMenu({ ...deps(), ...overrides }).find(entry => entry.id === id)!;

    it('offers contents for text, structured documents, code and configuration files', () => {
        const action = copyChild('copy-text-files');
        for (const paths of [
            ['note.md'], ['plan.arch.md', 'data.mmap.json', 'icon.svg'],
            ['index.ts', 'style.css', 'main.cpp'], ['.env', 'Dockerfile', '.kiao-files'],
        ]) expect(action.enabledWhen!(ctxOf(paths)), paths.join(', ')).toBe(true);
    });

    it('hides contents on directories, empty selections and selections containing binaries', () => {
        const action = copyChild('copy-text-files');
        for (const paths of [[], ['image.png'], ['note.md', 'manual.pdf'], ['note.md', 'folder']]) {
            expect(action.enabledWhen!(ctxOf(paths))).toBe(false);
        }
        const folder = { ...ctxOf(['folder.md']), pointedFile: { path: 'folder.md', isDirectory: true } };
        expect(action.enabledWhen!(folder)).toBe(false);
        const parent = item('copy-as', { isTextFile: (path: string) => path !== 'folder.md' && isReadableAsText(path) });
        expect(parent.children!.find(child => child.id === 'copy-text-files')!
            .enabledWhen!(ctxOf(['note.md', 'folder.md']))).toBe(false);
    });

    it('copies the complete selection', async () => {
        const copyTextFiles = vi.fn();
        const parent = item('copy-as', { clipboard: { copyTextFiles } });
        await parent.children!.find(child => child.id === 'copy-text-files')!.execute!(ctxOf(['a.md', 'b.json']));
        expect(copyTextFiles).toHaveBeenCalledWith(['a.md', 'b.json']);
    });

    it('offers paste only on folders with a compatible system clipboard, including the root', async () => {
        const pasteTextFiles = vi.fn();
        const action = item('paste-text-files-row', { clipboard: { hasTextFiles: true, pasteTextFiles } });
        expect(action.enabledWhen!(ctxOf(['file.md']))).toBe(false);
        for (const path of ['', 'destination']) {
            const ctx = { ...ctxOf([path]), pointedFile: { path, isDirectory: true } };
            expect(action.enabledWhen!(ctx)).toBe(true);
            expect(item('paste-text-files-row', { clipboard: { hasTextFiles: false } }).enabledWhen!(ctx)).toBe(false);
            await action.execute!(ctx);
            expect(pasteTextFiles).toHaveBeenLastCalledWith(path);
        }
    });

    it('opens a single file as secondary and offers nothing for folders', async () => {
        const openSecondary = vi.fn();
        const action = buildFileBrowserContextMenu({ ...deps(), openSecondary })
            .find(entry => entry.id === 'open-secondary')!;
        expect(action.label).toBe('Open secondary');
        expect(action.enabledWhen!(ctxOf(['notes/a.md']))).toBe(true);
        const folder = { ...ctxOf(['notes']), pointedFile: { path: 'notes', isDirectory: true } };
        expect(action.enabledWhen!(folder)).toBe(false);
        expect(action.enabledWhen!(ctxOf(['a.md', 'b.md']))).toBe(false);
        expect(action.enabledWhen!({ ...ctxOf([]), isEmptyArea: true })).toBe(false);
        await action.execute!(ctxOf(['notes/a.md']));
        expect(openSecondary).toHaveBeenCalledWith('notes/a.md');
    });

    it('pastes into the browsed folder from its empty area', async () => {
        const pasteTextFiles = vi.fn();
        const action = item('paste-text-files-empty', { clipboard: { hasTextFiles: true, pasteTextFiles } });
        const ctx = { ...ctxOf([]), currentPath: 'destination', isEmptyArea: true };
        expect(action.enabledWhen!(ctx)).toBe(true);
        await action.execute!(ctx);
        expect(pasteTextFiles).toHaveBeenCalledWith('destination');
    });
});
