import { useState, useEffect, useMemo, useRef } from 'react';
import { FileWriteQueue, useWorkerClient } from '@kiao-dashboard-core';
import { ArchDiaFile, DiagramScene, ArchDiaLayout, RelationBend, parseArchDiaFile, parseArchDiaSources, serializeArchDiaFile, getCombinedSource, ensureAllPositions, plantumlExtractor, resetLayout as computeResetLayout, applyPlantUmlLayout as computePlantUml, applyTreemapLayout as computeTreemap } from '@kiao-dashboard-kit/archdia';

export interface ArchDiaState {
    archDiaFile: ArchDiaFile | null;
    fileContent: string;
    /** Diagram structure inferred from PlantUML — never persisted. */
    scene: DiagramScene;
    loading: boolean;
    error: string | null;
    updateSource: (newSource: string) => Promise<void>;
    updateLayout: (newLayout: ArchDiaLayout) => Promise<void>;

    updatePositions: (updates: Record<string, { x: number; y: number }>) => Promise<void>;
    /** Null straightens. */
    updateBends: (updates: Record<string, RelationBend | null>) => Promise<void>;
    updateDescriptionsRaw: (descriptionsRaw: string | undefined) => Promise<void>;
    updateRawContent: (newContent: string) => Promise<void>;
    resetLayout: () => Promise<void>;
    applyPlantUmlLayout: () => Promise<void>;
    applyTreemapLayout: () => Promise<void>;
}

function parseDiagram(text: string) {
    const source = parseArchDiaSources(text).map(block => block.source).join('\n\n');
    return parseArchDiaFile(text, extractScene(source));
}

const EMPTY_SCENE: DiagramScene = { components: [], containers: [], relations: [] };

function extractScene(combinedSource: string): DiagramScene {
    return {
        components: plantumlExtractor.extractComponents(combinedSource),
        containers: plantumlExtractor.extractContainers(combinedSource),
        relations: plantumlExtractor.extractRelations(combinedSource),
    };
}

/**
 * Loads and parses an .arch.md file.
 * Scene is re-derived from source; only layout is persisted.
 */
export function useArchDiaState(filePath: string | undefined): ArchDiaState {
    const client = useWorkerClient();
    const [archDiaFile, setArchDiaFile] = useState<ArchDiaFile | null>(null);
    const [fileContent, setFileContent] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const writes = useMemo(() => new FileWriteQueue(), []);
    const opening = useMemo(() => ({ edit: 0 }), [filePath, client]);
    const active = useRef(opening);
    active.current = opening;

    useEffect(() => {
        setArchDiaFile(null);
        setFileContent('');
        if (!filePath) {
            setLoading(false);
            return;
        }

        let cancelled = false;

        async function load() {
            setLoading(true);
            setError(null);
            try {
                await writes.pending?.catch(() => {});
                if (cancelled) return;
                const text = await client.getFileText(filePath!);
                const parsed = await parseDiagram(text);

                if (!cancelled) {
                    setArchDiaFile(parsed);
                    const needsLayout = !text.includes('\n===\n');
                    const content = needsLayout ? serializeArchDiaFile(parsed) : text;
                    setFileContent(content);
                    if (needsLayout) await writes.enqueue(() => client.update(filePath!, content));
                }
            } catch (e: any) {
                if (!cancelled) {
                    setError(e.message || 'Failed to load file');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        load();
        return () => { cancelled = true; };
    }, [filePath, client, writes]);

    const scene = useMemo((): DiagramScene => {
        if (!archDiaFile) return EMPTY_SCENE;
        return extractScene(getCombinedSource(archDiaFile));
    }, [archDiaFile]);

    // Raw input is visible immediately. Parsing and persistence may finish after another edit.
    const saveDiagram = (change: ArchDiaFile | (() => Promise<ArchDiaFile>), raw?: string): Promise<void> => {
        if (!filePath) return Promise.resolve();
        const edit = ++opening.edit;
        if (raw !== undefined) setFileContent(raw);
        const display = (model: ArchDiaFile) => {
            const text = raw ?? serializeArchDiaFile(model);
            if (active.current === opening && opening.edit === edit) {
                setArchDiaFile(model);
                if (raw === undefined) setFileContent(text);
            }
            return text;
        };
        if (typeof change === 'function') {
            return writes.enqueue(async () => {
                if (raw !== undefined && edit < opening.edit) return;
                await client.update(filePath, display(await change()));
            });
        }
        const text = display(change);
        return writes.enqueue(() => client.update(filePath, text));
    };

    const updateSource = async (newSource: string) => {
        if (!archDiaFile || !filePath) return;

        const newScene = extractScene(newSource);
        await saveDiagram(async () => ({
            sources: [{ source: newSource }], descriptionsRaw: archDiaFile.descriptionsRaw,
            layout: await ensureAllPositions(archDiaFile.layout, newScene),
        }));
    };

    const updateDescriptionsRaw = async (newDescriptionsRaw: string | undefined) => {
        if (!archDiaFile || !filePath) return;
        await saveDiagram({ ...archDiaFile, descriptionsRaw: newDescriptionsRaw });
    };

    const updateLayout = async (newLayout: ArchDiaLayout) => {
        if (!archDiaFile || !filePath) return;
        await saveDiagram({ ...archDiaFile, layout: newLayout });
    };



    const updatePositions = async (updates: Record<string, { x: number; y: number }>) => {
        if (!archDiaFile || !filePath) return;
        const newPositions = { ...archDiaFile.layout.positions };
        for (const [id, pos] of Object.entries(updates)) {
            const prev = newPositions[id];
            newPositions[id] = { ...prev, ...pos };
        }
        const newLayout: ArchDiaLayout = { ...archDiaFile.layout, positions: newPositions };
        await saveDiagram({ ...archDiaFile, layout: newLayout });
    };

    // Null deletes a bend; empty `bends` is omitted.
    const updateBends = async (updates: Record<string, RelationBend | null>) => {
        if (!archDiaFile || !filePath) return;
        const newBends = { ...archDiaFile.layout.bends };
        for (const [key, bend] of Object.entries(updates)) {
            if (bend) newBends[key] = bend; else delete newBends[key];
        }
        const newLayout: ArchDiaLayout = { ...archDiaFile.layout, bends: Object.keys(newBends).length > 0 ? newBends : undefined };
        await saveDiagram({ ...archDiaFile, layout: newLayout });
    };

    const resetLayout = async () => {
        if (!archDiaFile || !filePath) return;
        setLoading(true);
        try {
            await saveDiagram(() => computeResetLayout(archDiaFile, scene));
        } finally {
            if (active.current === opening) setLoading(false);
        }
    };

    const applyPlantUmlLayout = async () => {
        if (!archDiaFile || !filePath) return;
        setLoading(true);
        try {
            await saveDiagram(() => computePlantUml(archDiaFile, scene));
        } finally {
            if (active.current === opening) setLoading(false);
        }
    };

    const applyTreemapLayout = async () => {
        if (!archDiaFile || !filePath) return;
        setLoading(true);
        try {
            await saveDiagram(computeTreemap(archDiaFile, scene));
        } finally {
            if (active.current === opening) setLoading(false);
        }
    };

    const updateRawContent = async (newContent: string) => {
        if (!filePath) return;
        try {
            await saveDiagram(() => parseDiagram(newContent), newContent);
        } catch (e) {
            console.error('ArchDia template parse error:', e);
        }
    };

    return { archDiaFile, fileContent, scene, loading, error, updateSource, updateLayout, updatePositions, updateBends, updateDescriptionsRaw, resetLayout, applyPlantUmlLayout, applyTreemapLayout, updateRawContent };
}
