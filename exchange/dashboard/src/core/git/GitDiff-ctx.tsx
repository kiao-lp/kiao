import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

export interface GitDiffTarget {
    /** Path of the file to diff, relative to the top level of the repository holding it. */
    path: string;
    /** Source path of a rename or copy, relative to the same repository. */
    originalPath?: string;
    mode: 'staged' | 'unstaged' | 'conflicted';
    /**
     * The store folder that names that repository. It travels with the path because the two are
     * only meaningful together: the same relative path names a different file in another
     * repository, and the diff must keep reading the one it was opened on even after the browser
     * has moved elsewhere.
     */
    folder: string;
    /**
     * Git worktree path relative to the DCMS root (`GitStatus.root`). It is empty for a
     * worktree at or above the DCMS root. For a nested repository, the diff joins `root`
     * with `path` to open the working-tree file in the browser.
     */
    root: string;
}

interface GitDiffContextType {
    diffTarget: GitDiffTarget | null;
    openDiff: (target: GitDiffTarget) => void;
    closeDiff: () => void;
    /** Bumped after Git mutations or a save so the status and diff are read again. */
    refreshToken: number;
    requestRefresh: () => void;
    /**
     * The working-tree pane's unsaved edits, or null when there are none for this base. Held here
     * rather than in the view because the panel belongs to the central area showing it: navigating
     * to another document or board brings up a new area with a new panel, which restores what was
     * typed instead of dropping it. A base that has moved under the draft — the file was reverted
     * or saved elsewhere — reads as no draft: what was typed was against other lines.
     */
    readDraft: (base: string) => string | null;
    /** Writes the draft, on every keystroke of the working-tree pane. */
    storeDraft: (base: string, text: string) => void;
    /** Drops the draft: the pane is clean again, saved, or closed. */
    clearDraft: (saved?: { target: GitDiffTarget; text: string }) => void;
    savingFiles: ReadonlySet<string>;
    runSave: (storePath: string, save: () => Promise<void>) => Promise<void>;
}

const GitDiffContext = createContext<GitDiffContextType | null>(null);

const sameFile = (a: GitDiffTarget | null, b: GitDiffTarget) =>
    a !== null && a.path === b.path && a.folder === b.folder && a.root === b.root;

export const useGitDiff = (): GitDiffContextType => {
    const ctx = useContext(GitDiffContext);
    if (!ctx) {
        throw new Error('useGitDiff must be used within a GitDiffProvider');
    }
    return ctx;
};

export const useGitDiffOptional = (): GitDiffContextType | null => useContext(GitDiffContext);

export const GitDiffProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [diffTarget, setDiffTarget] = useState<GitDiffTarget | null>(null);
    const [refreshToken, setRefreshToken] = useState(0);
    const activeSaves = useRef(new Set<string>());
    const [savingFiles, setSavingFiles] = useState<ReadonlySet<string>>(new Set());
    // The draft lives in a ref: nothing renders from it — the pane reads it once after loading
    // and writes it on every keystroke — so it must never re-render anything. One slot is enough:
    // one diff is open at a time, and opening another drops what was typed in this one.
    const draft = useRef<{ base: string; text: string } | null>(null);
    // What `openDiff` compares against. The state setter's updater must stay pure — StrictMode
    // runs it twice — so the current target is read off a mirror rather than found inside one.
    const latest = useRef(diffTarget);
    latest.current = diffTarget;

    // The working-tree draft belongs to the file, even while its staged diff is open.
    const openDiff = useCallback((target: GitDiffTarget) => {
        const prev = latest.current;
        if (prev && sameFile(prev, target)) {
            if (prev.mode === target.mode && prev.originalPath === target.originalPath) return;
        } else {
            draft.current = null;
        }
        setDiffTarget(target);
    }, []);
    // Closing is abandoning: reopening the file reads it fresh, like a view that unmounted.
    const closeDiff = useCallback(() => {
        draft.current = null;
        setDiffTarget(null);
    }, []);
    const requestRefresh = useCallback(() => setRefreshToken(t => t + 1), []);

    const readDraft = useCallback((base: string): string | null => {
        const held = draft.current;
        if (!held) return null;
        if (held.base !== base) {
            draft.current = null;
            return null;
        }
        return held.text;
    }, []);
    const storeDraft = useCallback((base: string, text: string) => {
        draft.current = { base, text };
    }, []);
    const clearDraft = useCallback((saved?: { target: GitDiffTarget; text: string }) => {
        if (!saved || (sameFile(latest.current, saved.target) && draft.current?.text === saved.text)) draft.current = null;
    }, []);
    const runSave = useCallback(async (storePath: string, save: () => Promise<void>) => {
        const active = activeSaves.current;
        if (active.has(storePath)) return;
        active.add(storePath);
        setSavingFiles(new Set(active));
        try {
            await save();
        } finally {
            active.delete(storePath);
            setSavingFiles(new Set(active));
        }
    }, []);

    const value = useMemo(() => ({
        diffTarget, openDiff, closeDiff, refreshToken, requestRefresh,
        readDraft, storeDraft, clearDraft, savingFiles, runSave,
    }), [diffTarget, openDiff, closeDiff, refreshToken, requestRefresh, readDraft, storeDraft, clearDraft, savingFiles, runSave]);

    return <GitDiffContext.Provider value={value}>{children}</GitDiffContext.Provider>;
};
