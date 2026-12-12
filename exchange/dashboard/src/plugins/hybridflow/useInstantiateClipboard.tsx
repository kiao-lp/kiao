import { useCallback, useEffect, useRef } from 'react';
import { useCentralStack } from '@kiao-dashboard-core';
import { TemplateBatchInstantiation } from '@kiao-dashboard-kit/template-fields';
import { instantiateTemplate } from '@kiao-dashboard-kit/template-lang';
import type { BoardClip } from './boardClip';
import { prepareClipboardTemplates } from './boardClipTemplates';
import { BOARD_TAB_ID } from './constants';

const PANEL_ID = 'clipboard-template-instantiation';

export const useInstantiateClipboard = (handle: string | null) => {
    const { push, close } = useCentralStack();
    const opening = useRef(0);

    useEffect(() => () => close(PANEL_ID), [close, handle]);

    return useCallback((clip: BoardClip, finish: (filled: BoardClip) => void) => {
        const { groups, needsForm, apply } = prepareClipboardTemplates(clip);
        if (!needsForm) {
            const literals = Object.fromEntries(groups.flatMap(({ fields }) =>
                fields.map(({ id, template }) => [id, instantiateTemplate({}, template, {})]),
            ));
            finish(apply(literals));
            return;
        }

        let finished = false;
        const title = clip.kind === 'workflow' ? 'Instantiate workflow'
            : clip.flowNodes.length === 1 ? 'Instantiate card' : 'Instantiate cards';

        push({
            id: PANEL_ID,
            host: BOARD_TAB_ID,
            title,
            closeLabel: 'Cancel',
            onClose: () => { finished = true; },
            content: (
                <TemplateBatchInstantiation
                    key={++opening.current}
                    groups={groups}
                    onInstantiate={values => {
                        if (finished) return;
                        finished = true;
                        close(PANEL_ID);
                        finish(apply(values));
                    }}
                />
            ),
        });
    }, [close, push]);
};
