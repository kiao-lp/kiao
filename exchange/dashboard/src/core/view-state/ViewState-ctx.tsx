import React, { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useWorkerClient } from 'src/core/files/service/ui';
import { createViewStateStore, openViewStateDocument, type ViewStateStore } from './viewStateDocument';
import { viewStateDocFor } from './viewStateModel';

const currentViewStateDoc = () => viewStateDocFor(window.innerWidth);
const subscribeViewport = (onResize: () => void) => {
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
};
export const useViewportViewStateDoc = () => useSyncExternalStore(subscribeViewport, currentViewStateDoc);

const ViewStateContext = createContext<ViewStateStore | null>(null);
export const ViewStateReady: React.FC<{ children: React.ReactNode }> = ({ children }) =>
    useContext(ViewStateContext) ? <>{children}</> : <div>Loading view state…</div>;

export const useViewStateStore = (localOnly = false): ViewStateStore => {
    const store = useContext(ViewStateContext);
    const local = useRef<ViewStateStore | null>(null);
    if (store && !localOnly) return store;
    return local.current ??= createViewStateStore();
};

type OpenDocument = Awaited<ReturnType<typeof openViewStateDocument>>;

export const ViewStateProvider: React.FC<{
    children: React.ReactNode;
    /** Defer the gate to ViewStateReady so independent startup requests can begin immediately. */
    waitForLoad?: boolean;
}> = ({ children, waitForLoad = true }) => {
    const worker = useWorkerClient();
    const name = useViewportViewStateDoc();
    const documents = useMemo(() => new Map<string, Promise<OpenDocument>>(), [worker]);
    const [active, setActive] = useState<OpenDocument | null>(null);

    useEffect(() => {
        let requested = true;
        let opening = documents.get(name);
        if (!opening) {
            opening = openViewStateDocument(worker, name);
            documents.set(name, opening);
        }
        // Keep the current editor mounted while the other screen's preferences load.
        void opening.then(doc => { if (requested) setActive(doc); });
        return () => { requested = false; };
    }, [documents, name, worker]);

    useEffect(() => {
        if (!active) return;
        const onHide = () => { if (document.visibilityState === 'hidden') active.flush(); };
        document.addEventListener('visibilitychange', onHide);
        window.addEventListener('beforeunload', active.flush);
        return () => {
            document.removeEventListener('visibilitychange', onHide);
            window.removeEventListener('beforeunload', active.flush);
            active.flush();
        };
    }, [active]);

    return <ViewStateContext.Provider value={active?.store ?? null}>
        {waitForLoad ? <ViewStateReady>{children}</ViewStateReady> : children}
    </ViewStateContext.Provider>;
};
