import { useCallback, useRef, useState } from 'react';
import { useDashboardConfig, useDashboardConfigWriter } from '../config/DashboardConfig-ctx';
import { pluginCatalogue, PluginCatalogueEntry, usePluginAssembly } from '../extensibility/assembly';

export interface PluginsController {
    /** Every plugin this build carries, whether or not the store switched it on. */
    catalogue: PluginCatalogueEntry[];
    enabled: string[];
    /** Ids the store asks for that this build was not assembled with. */
    missing: string[];
    saving: string | null;
    error: string | null;
    toggle: (id: string, on: boolean) => Promise<void>;
}

/** Plugin state for Extensions and Components. Toggling writes config; the assembly reloads the modules the store asks for, so the panel appears without a page reload. */
export const usePlugins = (): PluginsController => {
    const config = useDashboardConfig();
    const { save } = useDashboardConfigWriter();
    const { missing } = usePluginAssembly();
    const [enabled, setEnabled] = useState<string[]>(config.plugins);
    const [saving, setSaving] = useState<string | null>(null);
    const writing = useRef(false);
    const [error, setError] = useState<string | null>(null);

    const toggle = useCallback(async (id: string, on: boolean) => {
        if (writing.current) return;
        writing.current = true;
        // Catalogue order determines load order; click order must not affect it.
        const next = pluginCatalogue
            .map(entry => entry.id)
            .filter(entry => (entry === id ? on : enabled.includes(entry)));
        setEnabled(next);
        setSaving(id);
        try {
            await save({ ...config, plugins: next });
            setError(null);
        } catch (e: any) {
            setError(e?.message ?? String(e));
            setEnabled(enabled);
        } finally {
            writing.current = false;
            setSaving(null);
        }
    }, [config, enabled, save]);

    return { catalogue: pluginCatalogue, enabled, missing, saving, error, toggle };
};
