import React, { createContext, useContext, useEffect, useState } from 'react';
import type { DashboardPlugin } from '../FileBasedPlugin';
import { useDashboardConfig } from '../../config/DashboardConfig-ctx';
import { loadPluginAssembly } from './pluginAssembly';

export interface PluginAssemblyValue {
    /** The manifests that loaded, in the order the store named them. */
    plugins: DashboardPlugin[];
    /** Store-named plugins absent from this build; shown in Extensions and Components. */
    missing: string[];
}

const PluginAssemblyContext = createContext<PluginAssemblyValue>({ plugins: [], missing: [] });

export const usePluginAssembly = (): PluginAssemblyValue => useContext(PluginAssemblyContext);

/** Blocks until the first set loads, then swaps whenever the store changes its selection. */
export const PluginAssemblyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { plugins: wanted } = useDashboardConfig();
    const [assembly, setAssembly] = useState<PluginAssemblyValue | null>(null);

    useEffect(() => {
        let cancelled = false;
        // The set on screen stays until the next one is ready, so a selection change never
        // blanks the page. Applying it remounts the providers below, as the stack has changed.
        loadPluginAssembly(wanted).then(loaded => {
            if (!cancelled) setAssembly(loaded);
        });
        return () => { cancelled = true; };
    }, [wanted]);

    if (assembly === null) {
        return <div>Loading plugins…</div>;
    }

    return (
        <PluginAssemblyContext.Provider value={assembly}>{children}</PluginAssemblyContext.Provider>
    );
};
