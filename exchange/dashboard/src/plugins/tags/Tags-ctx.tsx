import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useJsonListFile, useWorkerClient } from '@kiao-dashboard-core';
import { moveInArray } from '@kiao-dashboard-kit/reorder';
import {
    findTag, normalizeLabel, readTags, Tag, TAGS_PATH, tagsFileText, withTag,
} from './tagsFile';

interface TagsValue {
    tags: Tag[];
    /** True until the first read lands; nothing has a list to draw before that. */
    loading: boolean;
    /** Adds a word to the store's tags, with the first colour no tag holds, and gives it back. */
    add: (label: string) => Tag;
    /**
     * Renames the entry, and says whether it took: a word the list already holds elsewhere would
     * be the same tag twice, which the file cannot say. Cards carrying the old word keep it — see
     * [tagsFile](./tagsFile.ts).
     */
    rename: (index: number, label: string) => boolean;
    recolor: (index: number, color: string) => void;
    remove: (index: number) => void;
    /** Puts the tag at `from` at rank `to`: the order of the list is the order of the file. */
    move: (from: number, to: number) => void;
    /**
     * The list is wanted. Reads the file once; cheap to call again — the board's cards ask for it
     * as readily as the panel does, and neither of them knows whether the other has.
     */
    ensureLoaded: () => void;
    /** Reads the file again — it is an ordinary store file, and may be edited as one. */
    reload: () => void;
}

const TagsContext = createContext<TagsValue | null>(null);

export const useTags = (): TagsValue => {
    const context = useContext(TagsContext);
    if (!context) throw new Error('useTags must be used within a TagsProvider');
    return context;
};

/**
 * The store's tags, and the writes back to `kiao-user-config/tags.json`.
 *
 * It is mounted for the life of the application rather than for the life of a view, and for a
 * reason the bookmarks panel has too and one it has not. The panel lives in a tool bar, which every
 * navigation between documents replaces — so a panel-owned list would be read again on the way to
 * every document. And the list has a **second reader**: a board's cards wear its colours, and a
 * board is a main view. One list, read once, above both.
 *
 * The file is the store's, not the app's: read when something first asks for it and whenever it
 * asks again, never on a timer, and what is owed to it always leaves before a read.
 */
export const TagsProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const client = useWorkerClient();

    const { items: tags, held, loading, write, ensureLoaded, reload } =
        useJsonListFile(client, TAGS_PATH, readTags, tagsFileText);

    const add = useCallback((label: string): Tag => {
        const wanted = normalizeLabel(label);
        const known = findTag(held.current, wanted);
        if (known) return known;
        const { tags: next, tag } = withTag(held.current, wanted);
        write(next);
        return tag;
    }, [write]);

    const rename = useCallback((index: number, label: string): boolean => {
        const wanted = normalizeLabel(label);
        const current = held.current[index];
        if (!current || !wanted) return false;
        // A word the list already holds elsewhere would be the same tag twice, which the file
        // cannot say and the panel must not write. The panel is told, and puts the box back.
        const clash = findTag(held.current, wanted);
        if (clash && clash !== current) return false;
        write(held.current.map((tag, i) => (i === index ? { ...tag, label: wanted } : tag)));
        return true;
    }, [write]);

    const recolor = useCallback((index: number, color: string) => {
        if (!held.current[index]) return;
        // Lower case, which is how the file is read back: a colour picked as `#3987E5` and one
        // read as `#3987e5` are the same colour, and the file should not show both spellings.
        const hex = color.trim().toLowerCase();
        write(held.current.map((tag, i) => (i === index ? { ...tag, color: hex } : tag)));
    }, [write]);

    const remove = useCallback((index: number) => {
        if (!held.current[index]) return;
        write(held.current.filter((_, i) => i !== index));
    }, [write]);

    const move = useCallback((from: number, to: number) => {
        if (!held.current[from] || !held.current[to] || from === to) return;
        write(moveInArray(held.current, from, to));
    }, [write]);

    const value = useMemo<TagsValue>(
        () => ({ tags, loading, add, rename, recolor, remove, move, ensureLoaded, reload }),
        [tags, loading, add, rename, recolor, remove, move, ensureLoaded, reload],
    );

    return <TagsContext.Provider value={value}>{children}</TagsContext.Provider>;
};
