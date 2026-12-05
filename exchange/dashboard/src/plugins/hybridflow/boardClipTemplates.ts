import { prepareClipboardTemplates as prepare } from 'kiao-worker/template-lang';
import type { BoardClip } from './boardClip';
import { readSettings } from './flowNodeSettings';
import { readType } from './flowNodeType';

export const prepareClipboardTemplates = (source: BoardClip) =>
    prepare(source, node => readType(node.type, readSettings(node.settings)));
