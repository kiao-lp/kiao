import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useJsonListFile, useWorkerClient } from '@kiao-dashboard-core';
import {
    Decision, DecisionSource, DECISIONS_PATH, displayNameOf, parseDecision,
    readSources, sourcesFileText, withSourcePaths,
} from './decisionsFile';

interface DecisionsValue {
    sources: DecisionSource[];
    sourcesLoading: boolean;
    decisions: Decision[];
    decisionsLoading: boolean;
    addSourcePaths: (paths: string[]) => void;
    updateSource: (index: number, patch: Partial<DecisionSource>) => void;
    removeSource: (index: number) => void;
    ensureLoaded: () => void;
    reload: () => void;
}

const DecisionsContext = createContext<DecisionsValue | null>(null);

export const useDecisions = (): DecisionsValue => {
    const context = useContext(DecisionsContext);
    if (!context) throw new Error('useDecisions must be used within a DecisionsProvider');
    return context;
};

export const DecisionsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const client = useWorkerClient();
    const { items: sources, held, write, loading: sourcesLoading, readId, ensureLoaded, reload } =
        useJsonListFile(client, DECISIONS_PATH, readSources, sourcesFileText);
    const [decisions, setDecisions] = useState<Decision[]>([]);
    const [decisionsLoading, setDecisionsLoading] = useState(false);

    const addSourcePaths = useCallback((paths: string[]) => {
        const next = withSourcePaths(held.current, paths);
        if (next.length !== held.current.length) write(next);
    }, [write]);

    const updateSource = useCallback((index: number, patch: Partial<DecisionSource>) => {
        if (!held.current[index]) return;
        write(held.current.map((source, i) => (i === index ? { ...source, ...patch } : source)));
    }, [write]);

    const removeSource = useCallback((index: number) => {
        if (!held.current[index]) return;
        write(held.current.filter((_, i) => i !== index));
    }, [write]);

    useEffect(() => {
        if (readId === null) return;
        let cancelled = false;
        setDecisionsLoading(true);
        Promise.all(sources.map(async source => {
            const files = await client.listFiles(source.path).catch(() => []);
            const markdown = files.filter(file => !file.isDirectory && file.path.toLowerCase().endsWith('.md'));
            const parsed = await Promise.all(markdown.map(async file => {
                const text = await client.getFileText(file.path).catch(() => '');
                return text ? parseDecision(file.path, displayNameOf(source), text) : null;
            }));
            return parsed.filter((d): d is Decision => d !== null);
        })).then(groups => {
            if (cancelled) return;
            setDecisions(groups.flat());
            setDecisionsLoading(false);
        });
        return () => { cancelled = true; };
    }, [client, sources, readId]);

    const value = useMemo<DecisionsValue>(
        () => ({
            sources, sourcesLoading, decisions, decisionsLoading,
            addSourcePaths, updateSource, removeSource, ensureLoaded, reload,
        }),
        [sources, sourcesLoading, decisions, decisionsLoading, addSourcePaths, updateSource, removeSource, ensureLoaded, reload],
    );

    return <DecisionsContext.Provider value={value}>{children}</DecisionsContext.Provider>;
};
