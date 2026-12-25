import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useJsonListFile, useWorkerClient } from '@kiao-dashboard-core';
import { moveInArray } from '@kiao-dashboard-kit/reorder';
import {
    BOOKMARKS_PATH, Bookmark, bookmarksFileText, linkOfPath, newBookmark, readBookmarks,
} from './bookmarksFile';

export type BookmarkPatch = Partial<Pick<Bookmark, 'title' | 'link' | 'note'>>;

interface BookmarksValue {
    bookmarks: Bookmark[];
    /** Until the first read completes. */
    loading: boolean;
    /** Returns the index added at. */
    add: (path: string, title: string) => number;
    update: (index: number, patch: BookmarkPatch) => void;
    remove: (index: number) => void;
    /** List order is file order. */
    move: (from: number, to: number) => void;
    /** Reads once; repeated calls do not re-read. */
    ensureLoaded: () => void;
    /** Re-reads; the file may be edited outside the panel. */
    reload: () => void;
}

const BookmarksContext = createContext<BookmarksValue | null>(null);

export const useBookmarks = (): BookmarksValue => {
    const context = useContext(BookmarksContext);
    if (!context) throw new Error('useBookmarks must be used within a BookmarksProvider');
    return context;
};

/**
 * Owns the bookmarks file for the app lifetime; panel-owned state would be lost on remount.
 * Reads lazily and on `reload()`; pending writes flush before a read.
 */
export const BookmarksProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const client = useWorkerClient();

    const { items: bookmarks, held, loading, write, ensureLoaded, reload } =
        useJsonListFile(client, BOOKMARKS_PATH, readBookmarks, bookmarksFileText);

    const add = useCallback((path: string, title: string): number => {
        const at = held.current.length;
        write([...held.current, newBookmark(title, linkOfPath(path))]);
        return at;
    }, [write]);

    const update = useCallback((index: number, patch: BookmarkPatch) => {
        if (!held.current[index]) return;
        write(held.current.map((bookmark, i) => (i === index ? { ...bookmark, ...patch } : bookmark)));
    }, [write]);

    const remove = useCallback((index: number) => {
        if (!held.current[index]) return;
        write(held.current.filter((_, i) => i !== index));
    }, [write]);

    const move = useCallback((from: number, to: number) => {
        if (!held.current[from] || !held.current[to] || from === to) return;
        write(moveInArray(held.current, from, to));
    }, [write]);

    const value = useMemo<BookmarksValue>(() => ({
        bookmarks, loading, add, update, remove, move, ensureLoaded, reload,
    }), [bookmarks, loading, add, update, remove, move, ensureLoaded, reload]);

    return <BookmarksContext.Provider value={value}>{children}</BookmarksContext.Provider>;
};
