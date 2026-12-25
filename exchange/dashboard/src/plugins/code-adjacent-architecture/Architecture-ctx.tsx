import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useJsonListFile, useWorkerClient } from '@kiao-dashboard-core';
import { readSources, sourcesFileText } from './architectureFile';
import { type Kind, sourcesPath } from './constants';

function useSourceList(kind: Kind) {
    return useJsonListFile(useWorkerClient(), sourcesPath(kind), readSources, sourcesFileText);
}

type ArchitectureState = {
    kind: Kind;
    setKind: (kind: Kind) => void;
    query: string;
    setQuery: (query: string) => void;
    sources: Record<Kind, ReturnType<typeof useSourceList>>;
};

const ArchitectureContext = createContext<ArchitectureState | null>(null);

export const useArchitecture = () => {
    const context = useContext(ArchitectureContext);
    if (!context) throw new Error('useArchitecture requires an ArchitectureProvider');
    return context;
};

// Keep each pending write bound to its own file when switching tabs or moving the panel.
export function ArchitectureProvider({ children }: { children?: ReactNode }) {
    const [kind, setKind] = useState<Kind>('decisions');
    const [query, setQuery] = useState('');
    const sources = {
        decisions: useSourceList('decisions'),
        constraints: useSourceList('constraints'),
        principles: useSourceList('principles'),
        evaluations: useSourceList('evaluations'),
    };
    return <ArchitectureContext.Provider value={{ kind, setKind, query, setQuery, sources }}>
        {children}
    </ArchitectureContext.Provider>;
}

export function useSources(kind: Kind) {
    const list = useArchitecture().sources[kind];
    const { ensureLoaded } = list;
    useEffect(() => { ensureLoaded(); }, [ensureLoaded]);
    return list;
}

export function sourceListError(kind: Kind, error: ReturnType<typeof useSourceList>['error']) {
    if (error === 'read') return `Could not read ${sourcesPath(kind)}. Check that it contains a JSON list.`;
    if (error === 'write') return `Could not save ${sourcesPath(kind)}. Your changes are still in this panel.`;
}
