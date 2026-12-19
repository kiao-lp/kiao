import debounce from 'lodash.debounce';
import { WorkerError, type WorkerClient } from 'kiao-worker';
import {
    type DirtyKey, EMPTY_VIEW_STATE, type ViewStateFile, type ViewStateScope,
    dirtyKeyId, isUnchanged, mergeDirtyInto, normalizeViewState, withFileScope, withFolderScope, withGlobal,
} from './viewStateModel';

export function createViewStateStore(initial = EMPTY_VIEW_STATE, onChange?: (key: DirtyKey) => void) {
    let state = initial;
    const listeners = new Set<() => void>();
    const publish = (next: ViewStateFile) => {
        state = next;
        listeners.forEach(listener => listener());
    };
    const change = (next: ViewStateFile, key: DirtyKey) => {
        onChange?.(key);
        publish(next);
    };

    return {
        getSnapshot: () => state,
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        restore: (saved: ViewStateFile) => {
            if (!isUnchanged(state, saved)) publish(saved);
        },
        setFileScope: (path: string, key: string, value: ViewStateScope) => {
            if (!isUnchanged(state.files[path]?.[key], value)) {
                change(withFileScope(state, path, key, value, Date.now()), { section: 'files', path, key });
            }
        },
        setFolderScope: (path: string, key: string, value: ViewStateScope) => {
            if (!isUnchanged(state.folders[path]?.[key], value)) {
                change(withFolderScope(state, path, key, value), { section: 'folders', path, key });
            }
        },
        setGlobal: (key: string, value: unknown) => {
            if (!isUnchanged(state.global[key], value)) {
                change(withGlobal(state, key, value), { section: 'global', key });
            }
        },
    };
}

export type ViewStateStore = ReturnType<typeof createViewStateStore>;

const isMissing = (error: unknown) => error instanceof WorkerError && error.response.status === 404;

/** Each screen size owns its in-memory edits, debounce timer and sequence of writes. */
export async function openViewStateDocument(worker: WorkerClient, name: string) {
    const readRemote = async () => {
        try {
            return normalizeViewState(await worker.getConfigJson(name));
        } catch (error) {
            if (!isMissing(error)) throw error;
            return undefined;
        }
    };

    let initial: ViewStateFile | undefined;
    try {
        initial = await readRemote();
        if (!initial) await worker.saveConfigJson(name, EMPTY_VIEW_STATE);
    } catch (error) {
        console.warn('View state: failed to load, running without persistence', error);
        return { store: createViewStateStore(), flush() {} };
    }

    const dirty = new Map<string, DirtyKey>();
    const write = async () => {
        if (!dirty.size) return;
        const changes = [...dirty.values()];
        dirty.clear();
        const snapshot = store.getSnapshot();
        try {
            // Other tabs may have changed different scopes since this document was opened.
            const remote = await readRemote() ?? EMPTY_VIEW_STATE;
            const merged = mergeDirtyInto(remote, snapshot, changes, Date.now());
            await worker.saveConfigJson(name, merged);
            // Adopt remote scopes and the pruned file list only if no newer local edit is pending.
            if (store.getSnapshot() === snapshot) store.restore(merged);
        } catch (error) {
            for (const key of changes) dirty.set(dirtyKeyId(key), key);
            console.warn('View state: failed to save', error);
        }
    };

    let pending = Promise.resolve();
    const enqueueWrite = () => { pending = pending.then(write); };
    const scheduleSave = debounce(enqueueWrite, 1500);
    const store = createViewStateStore(initial, key => {
        dirty.set(dirtyKeyId(key), key);
        scheduleSave();
    });

    return {
        store,
        flush() {
            scheduleSave.cancel();
            if (dirty.size) enqueueWrite();
        },
    };
}
