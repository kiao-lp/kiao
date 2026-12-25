import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePageNavigationKey } from '../app-routes';

export const MANUAL_INDEX = 'README.md';
export const MANUAL_TAB_ID = 'user-manual';
const MANUAL_PARAM = 'manual';

export interface ManualTopic {
    label: string;
    /** Path within docs/user-manual, optionally followed by a heading or text fragment. */
    page: string;
}

const manualSearch = (search: string, page: string | null) => {
    const params = new URLSearchParams(search);
    if (page === null) params.delete(MANUAL_PARAM);
    else params.set(MANUAL_PARAM, page);
    return params.toString();
};

/** A shareable manual address without the reader's workspace location. */
export const manualShareUrl = (page: string): string => {
    const url = new URL(import.meta.env.BASE_URL, window.location.origin);
    url.searchParams.set(MANUAL_PARAM, page);
    return url.href;
};

/** Manual navigation keeps the workspace page, including its own fragment and visit key. */
export const useManualNavigation = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const pageKey = usePageNavigationKey();
    const { pathname, search, hash } = location;
    const page = new URLSearchParams(search).get(MANUAL_PARAM);
    const visit = location.state?.manualVisit ?? pageKey;
    const target = useCallback((address: string | null) => ({
        pathname, search: manualSearch(search, address), hash,
    }), [pathname, search, hash]);
    const state = useMemo(() => ({
        ...location.state, dashboardPageKey: pageKey, manualVisit: location.key,
    }), [location.state, location.key, pageKey]);
    const go = useCallback((address: string | null) => navigate(target(address), {
        replace: address === null,
        state,
    }), [navigate, target, state]);
    return { page, visit, target, state, go };
};
