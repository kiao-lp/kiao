import { useMemo, useSyncExternalStore } from 'react';
import type { HarnessOption, HarnessOptions, HarnessOptionsEntry, WorkerClient } from 'kiao-worker';
import { useWorkerClient, TOOLBOX_CHANGED_EVENT } from '@kiao-dashboard-core';

/** Display fallback when reading options from an older runner. */
export const DEFAULT_HARNESS = 'claude';

const CLAUDE_MODELS: HarnessOption[] = [
    { value: 'opus', label: 'Opus' },
    { value: 'sonnet', label: 'Sonnet' },
    { value: 'haiku', label: 'Haiku' },
    { value: 'fable', label: 'Fable' },
];

const CLAUDE_EFFORTS: HarnessOption[] = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'xhigh', label: 'X-High' },
    { value: 'max', label: 'Max' },
];

const CLAUDE_PERMISSION_MODES: HarnessOption[] = [
    { value: 'manual', label: 'Manual' },
    { value: 'manualLive', label: 'Manual Live' },
    { value: 'bypassPermissions', label: 'Bypass permissions' },
];

/**
 * Display defaults for legacy conversation records and services predating harness lists.
 * These lists never establish that a CLI is enabled: only the service can answer.
 */
export const FALLBACK_HARNESS_OPTIONS: HarnessOptions = {
    models: CLAUDE_MODELS,
    efforts: CLAUDE_EFFORTS,
    permissionModes: CLAUDE_PERMISSION_MODES,
    harnesses: [{
        value: DEFAULT_HARNESS,
        label: 'Claude',
        models: CLAUDE_MODELS,
        efforts: CLAUDE_EFFORTS,
        permissionModes: CLAUDE_PERMISSION_MODES,
        defaultModel: 'opus',
        defaultEffort: 'max',
    }],
    defaultHarness: DEFAULT_HARNESS,
    defaultModel: 'opus',
    defaultEffort: 'max',
};

const UNKNOWN_HARNESS: HarnessOptionsEntry = { value: '', label: '', models: [], efforts: [], permissionModes: [] };

interface HarnessOptionsState {
    harnesses: HarnessOptionsEntry[];
    enabledHarnesses?: HarnessOption[];
    loading: boolean;
    /** A successful read established the current list, which may be empty. */
    loaded: boolean;
    refresh: () => void;
    optionsFor: (harness: string) => HarnessOptionsEntry;
}

interface OptionsSnapshot {
    options: HarnessOptions | null;
    loading: boolean;
}

interface OptionsStore {
    refresh: () => void;
    getSnapshot: () => OptionsSnapshot;
    subscribe: (listener: () => void) => () => void;
}

const stores = new WeakMap<WorkerClient, OptionsStore>();

const optionsStore = (client: WorkerClient): OptionsStore => {
    const existing = stores.get(client);
    if (existing) return existing;

    let snapshot: OptionsSnapshot = { options: null, loading: true };
    let generation = 0;
    let pending: Promise<void> | null = null;
    const listeners = new Set<() => void>();
    const publish = (next: OptionsSnapshot) => {
        snapshot = next;
        listeners.forEach(listener => listener());
    };
    const refresh = (event?: Event) => {
        if (!event && pending) return;
        const current = ++generation;
        if (snapshot.options === null && !snapshot.loading) publish({ options: null, loading: true });
        const read = client.getHarnessOptions()
            .then(data => {
                if (current === generation) publish({ options: withHarnesses(data), loading: false });
            })
            .catch(() => {
                if (current === generation) publish({ options: null, loading: false });
            })
            .finally(() => { if (pending === read) pending = null; });
        pending = read;
    };
    const store: OptionsStore = {
        refresh,
        getSnapshot: () => snapshot,
        subscribe: listener => {
            listeners.add(listener);
            if (listeners.size === 1) {
                stores.set(client, store);
                window.addEventListener(TOOLBOX_CHANGED_EVENT, refresh);
                refresh();
            }
            return () => {
                listeners.delete(listener);
                if (listeners.size > 0) return;
                window.removeEventListener(TOOLBOX_CHANGED_EVENT, refresh);
                if (stores.get(client) === store) stores.delete(client);
            };
        },
    };
    stores.set(client, store);
    return store;
};

/** The harnesses this deployment offers, refreshed after toolbox changes. **The lists are per harness**. */
export const useHarnessOptions = (): HarnessOptionsState => {
    const client = useWorkerClient();
    const store = useMemo(() => optionsStore(client), [client]);
    const { options, loading } = useSyncExternalStore(store.subscribe, store.getSnapshot);

    return useMemo(() => {
        const harnesses = options?.harnesses ?? [];
        return {
            harnesses,
            enabledHarnesses: options?.enabledHarnesses,
            loading,
            loaded: options !== null,
            refresh: store.refresh,
            optionsFor: (harness: string) => harnesses.find(entry => entry.value === harness) ?? UNKNOWN_HARNESS,
        };
    }, [options, loading, store]);
};

/** The payload read as a list of harnesses, whatever shape it came in. */
const withHarnesses = (data: HarnessOptions): HarnessOptions => {
    const fallback = FALLBACK_HARNESS_OPTIONS.harnesses![0];
    if (Array.isArray(data.harnesses)) {
        const listed = data.harnesses.map(entry => ({
            ...entry,
            label: entry.label || entry.value,
            models: entry.models ?? [],
            efforts: entry.efforts ?? [],
            permissionModes: entry.permissionModes ?? [],
        }));
        return { ...data, harnesses: listed, defaultHarness: data.defaultHarness || listed[0]?.value || '' };
    }
    const value = data.defaultHarness || fallback.value;
    const defaults = value === fallback.value ? fallback : UNKNOWN_HARNESS;
    return {
        ...data,
        harnesses: [{
            value,
            label: defaults.label || value,
            models: data.models?.length ? data.models : defaults.models,
            efforts: data.efforts?.length ? data.efforts : defaults.efforts,
            permissionModes: data.permissionModes?.length ? data.permissionModes : defaults.permissionModes,
        }],
        defaultHarness: value,
    };
};
