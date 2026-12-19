import { prepareClipboardTemplates as prepare } from 'kiao-worker/template-lang';
import { clipObject, type BoardClip } from './boardClip';
import { readSettings } from './flowNodeSettings';
import { DRAFT, READY, readStatus } from './flowNodeStatus';
import { isTask, readType } from './flowNodeType';

const typeOf = (node: Record<string, unknown>) => readType(node.type, readSettings(node.settings));

export const prepareClipboardTemplates = (source: BoardClip) => {
    const { groups, needsForm, apply } = prepare(source, typeOf);
    return {
        groups,
        needsForm,
        apply: (values: Record<string, string>): BoardClip => {
            const clip = apply(values);
            const nodes = clip.kind === 'nodes' ? clip.flowNodes : clip.clipboard.flowNodes;
            if (Array.isArray(nodes)) {
                for (const value of nodes) {
                    const node = clipObject(value);
                    if (node && readStatus(node.status) === DRAFT && isTask(typeOf(node))) node.status = READY;
                }
            }
            return clip;
        },
    };
};
