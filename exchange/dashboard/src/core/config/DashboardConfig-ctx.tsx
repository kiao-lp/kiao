import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { WorkerError } from 'kiao-worker';
import { useWorkerClient } from 'src/core/files/service/ui';
import { pluginCatalogue } from '../extensibility/assembly/pluginAssembly';
import pluginRenames from '../../plugins/renames.json';

/** Deployment flags in worker state (.kiao-config by default), inaccessible through the content file API. */
export const DASHBOARD_CONFIG_DOC = 'dashboard.json';

export interface DashboardConfig {
    /** When false, hides Conversations, including board flow-node execution. */
    chatEnabled: boolean;
    /** When false, all Git (Source Control) UI is hidden. */
    gitEnabled: boolean;
    /** Plugin ids in load order; unlisted plugins do not load. Missing config uses defaults. */
    plugins: string[];
}

const DISABLED_BY_DEFAULT_PLUGINS = new Set([
    'movie-edit',
    'ttst-edit',
    'file-optimizations',
    'three-d-model-view',
    'activity-log',
    'graph-edit',
    'epub-view',
    'code-adjacent-architecture',
    'cropt-view',
]);

export const DEFAULT_CONFIG: DashboardConfig = {
    chatEnabled: true,
    gitEnabled: true,
    plugins: pluginCatalogue.filter(entry => !DISABLED_BY_DEFAULT_PLUGINS.has(entry.id)).map(entry => entry.id),
};

/** Accept older field names because stored configuration outlives a build. */
type LegacyConfig = Partial<DashboardConfig> & {
    agentEnabled?: boolean;
    claudeCodeEnabled?: boolean;
};

const pluginRenamesById = new Map(Object.entries(pluginRenames));

/** Only explicit false disables a feature; any legacy chat flag can also disable Conversations. */
export const normalizeConfig = (raw: LegacyConfig | null | undefined): DashboardConfig => ({
    chatEnabled: raw?.chatEnabled !== false && raw?.agentEnabled !== false && raw?.claudeCodeEnabled !== false,
    gitEnabled: raw?.gitEnabled !== false,
    // An absent list uses defaults; an empty list intentionally loads none.
    plugins: Array.isArray(raw?.plugins)
        ? [...new Set(raw.plugins.map(id => pluginRenamesById.get(id) ?? id))]
        : DEFAULT_CONFIG.plugins,
});

const DashboardConfigContext = createContext<DashboardConfig>(DEFAULT_CONFIG);

export const useDashboardConfig = (): DashboardConfig => useContext(DashboardConfigContext);

export interface DashboardConfigWriter {
    /** Writes the document, then applies it to the running page. Rejects when the write fails. */
    save: (next: DashboardConfig) => Promise<void>;
}

const NO_WRITER: DashboardConfigWriter = {
    save: async () => { throw new Error('Dashboard configuration cannot be saved outside the Dashboard shell'); },
};

/** Outside the shell, only a reader is available; a save then reports that it cannot happen. */
const DashboardConfigWriterContext = createContext<DashboardConfigWriter | null>(null);

export const useDashboardConfigWriter = (): DashboardConfigWriter =>
    useContext(DashboardConfigWriterContext) ?? NO_WRITER;

/** Seeds missing config; blocks children until resolved. */
export const DashboardConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const workerClient = useWorkerClient();
    const [config, setConfig] = useState<DashboardConfig | null>(null);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const raw = await workerClient.getConfigJson<LegacyConfig>(DASHBOARD_CONFIG_DOC);
                if (!cancelled) setConfig(normalizeConfig(raw));
            } catch (e) {
                if (e instanceof WorkerError && e.response.status === 404) {
                    try {
                        await workerClient.saveConfigJson(DASHBOARD_CONFIG_DOC, DEFAULT_CONFIG);
                    } catch (saveErr) {
                        console.warn('Dashboard config: failed to create default config file', saveErr);
                    }
                    if (!cancelled) setConfig(DEFAULT_CONFIG);
                } else {
                    console.warn('Dashboard config: failed to load, using defaults', e);
                    if (!cancelled) setConfig(DEFAULT_CONFIG);
                }
            }
        };

        load();
        return () => { cancelled = true; };
    }, [workerClient]);

    const save = useCallback(async (next: DashboardConfig) => {
        await workerClient.saveConfigJson(DASHBOARD_CONFIG_DOC, next);
        setConfig(next);
    }, [workerClient]);

    const writer = useMemo<DashboardConfigWriter>(() => ({ save }), [save]);

    if (config === null) {
        return <div>Loading configuration…</div>;
    }

    return (
        <DashboardConfigContext.Provider value={config}>
            <DashboardConfigWriterContext.Provider value={writer}>{children}</DashboardConfigWriterContext.Provider>
        </DashboardConfigContext.Provider>
    );
};
