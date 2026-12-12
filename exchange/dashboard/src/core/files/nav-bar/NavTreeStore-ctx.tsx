import React, { createContext, useContext, useRef, useState } from 'react';
import { LoadedChildren } from './fileTreeModel';

/** App-lifetime state across tree remounts. Preserves listings, pending requests and scroll position. */
export interface TreeCache {
    children: LoadedChildren;
    setChildren: React.Dispatch<React.SetStateAction<LoadedChildren>>;
    /** Pending folder listings survive remounts to prevent duplicate requests. */
    inFlight: React.MutableRefObject<Map<string, symbol>>;
}

export function useTreeCache(): TreeCache {
    const [children, setChildren] = useState<LoadedChildren>({});
    const inFlight = useRef(new Map<string, symbol>());
    return { children, setChildren, inFlight };
}

export interface NavTreeStore extends TreeCache {
    /** Pixels; recording scroll position must not trigger a render. */
    scrollTop: React.MutableRefObject<number>;
    /** Last opened or toggled row (`''` for root); the Git panel follows this path. */
    focusedPath: string;
    setFocusedPath: React.Dispatch<React.SetStateAction<string>>;
}

const useOwnStore = (): NavTreeStore => {
    const cache = useTreeCache();
    const scrollTop = useRef(0);
    const [focusedPath, setFocusedPath] = useState<string>('');
    return { ...cache, scrollTop, focusedPath, setFocusedPath };
};

const NavTreeStoreContext = createContext<NavTreeStore | null>(null);

/** Must remain above plugin main views for the app lifetime. */
export const NavTreeStoreProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const store = useOwnStore();
    return <NavTreeStoreContext.Provider value={store}>{children}</NavTreeStoreContext.Provider>;
};

/** Without a provider, state belongs to the caller and is lost on unmount. */
export const useNavTreeStore = (): NavTreeStore => {
    const shared = useContext(NavTreeStoreContext);
    const own = useOwnStore();
    return shared ?? own;
};
