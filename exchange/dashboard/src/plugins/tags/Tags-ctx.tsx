import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useJsonListFile, useWorkerClient } from '@kiao-dashboard-core';
import { moveInArray } from '@kiao-dashboard-kit/reorder';
import {
    findTag, normalizeLabel, readTags, Tag, TAGS_PATH, tagsFileText, withTag,
} from './tagsFile';

export type TagRenameError = 'empty' | 'duplicate' | 'missing';

interface TagsValue {
    tags: Tag[];
    loading: boolean;
    /** A read has supplied the catalogue, including an empty catalogue on a 404. */
    loaded: boolean;
    error: 'read' | 'write' | null;
    /** Adds a word to the store's tags, with the first colour no tag holds, and gives it back. */
    add: (label: string) => Tag;
    rename: (previousLabel: string, label: string) => TagRenameError | undefined;
    recolor: (label: string, color: string) => void;
    remove: (label: string) => void;
    /** Puts the tag at `from` at rank `to`: the order of the list is the order of the file. */
    move: (from: number, to: number) => void;
    /**
     * The list is wanted. Reads the file once; cheap to call again — the board's cards ask for it
     * as readily as the panel does, and neither of them knows whether the other has.
     */
    ensureLoaded: () => void;
    /** Saves pending changes before reading the file again. */
    reload: () => void;
}

const TagsContext = createContext<TagsValue | null>(null);

export const useTags = (): TagsValue => {
    const context = useContext(TagsContext);
    if (!context) throw new Error('useTags must be used within a TagsProvider');
    return context;
};

/** The catalogue is shared by the panel and document tags for the life of the app. */
export const TagsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const client = useWorkerClient();
    const { items: tags, held, loading, loaded, error, write, ensureLoaded, reload } =
        useJsonListFile(client, TAGS_PATH, readTags, tagsFileText);
    const pendingAdds = useRef<Tag[]>([]);

    useEffect(() => {
        if (!loaded || !pendingAdds.current.length) return;
        const current = held.current;
        const next = pendingAdds.current.reduce((list, tag) => withTag(list, tag.label).tags, current);
        pendingAdds.current = [];
        if (next !== current) write(next);
    }, [held, loaded, write]);

    const add = useCallback((label: string): Tag => {
        // Document pickers can accept words before the catalogue is available.
        if (!loaded) {
            const { tags: next, tag } = withTag(pendingAdds.current, label);
            pendingAdds.current = next;
            return tag;
        }
        const { tags: next, tag } = withTag(held.current, label);
        if (next !== held.current) write(next);
        return tag;
    }, [held, loaded, write]);

    const rename = useCallback((previousLabel: string, label: string): TagRenameError | undefined => {
        const wanted = normalizeLabel(label);
        if (!wanted) return 'empty';
        const current = findTag(held.current, previousLabel);
        if (!current) return 'missing';
        const clash = findTag(held.current, wanted);
        if (clash && clash !== current) return 'duplicate';
        if (wanted !== current.label) {
            write(held.current.map(tag => tag === current ? { ...tag, label: wanted } : tag));
        }
    }, [held, write]);

    const recolor = useCallback((label: string, color: string) => {
        const current = findTag(held.current, label);
        if (!current) return;
        const hex = color.trim().toLowerCase();
        if (hex !== current.color) {
            write(held.current.map(tag => tag === current ? { ...tag, color: hex } : tag));
        }
    }, [held, write]);

    const remove = useCallback((label: string) => {
        const current = findTag(held.current, label);
        if (current) write(held.current.filter(tag => tag !== current));
    }, [held, write]);

    const move = useCallback((from: number, to: number) => {
        if (!held.current[from] || !held.current[to] || from === to) return;
        write(moveInArray(held.current, from, to));
    }, [held, write]);

    const value = useMemo<TagsValue>(
        () => ({ tags, loading, loaded, error, add, rename, recolor, remove, move, ensureLoaded, reload }),
        [tags, loading, loaded, error, add, rename, recolor, remove, move, ensureLoaded, reload],
    );

    return <TagsContext.Provider value={value}>{children}</TagsContext.Provider>;
};
