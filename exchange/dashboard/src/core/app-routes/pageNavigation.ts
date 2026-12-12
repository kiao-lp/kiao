import { useCallback } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';

const pageNavigationKey = (location: Location): string =>
    location.state?.dashboardPageKey ?? location.key;

/** Identifies a page visit across in-place updates to its query. */
export const usePageNavigationKey = (): string => pageNavigationKey(useLocation());

export const useReplacePageSearch = () => {
    const location = useLocation();
    const navigate = useNavigate();
    return useCallback((search: URLSearchParams) => {
        navigate({ pathname: location.pathname, search: search.toString(), hash: location.hash }, {
            replace: true,
            state: { ...location.state, dashboardPageKey: pageNavigationKey(location) },
        });
    }, [location, navigate]);
};
