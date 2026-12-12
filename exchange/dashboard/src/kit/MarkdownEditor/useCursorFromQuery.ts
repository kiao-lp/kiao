import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import type { EditorView } from '@codemirror/view';
import { useReplacePageSearch } from 'src/core/app-routes';

/** Consumes `?cursor=end` after placing the caret at the end of the open document. */
export const useCursorFromQuery = (view: EditorView | null, enabled: boolean): void => {
    const { search } = useLocation();
    const replaceSearch = useReplacePageSearch();

    useEffect(() => {
        const params = new URLSearchParams(search);
        if (!enabled || !view || params.get('cursor') !== 'end') return;

        view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
        view.focus();

        params.delete('cursor');
        replaceSearch(params);
    }, [enabled, search, view, replaceSearch]);
};
