import { extractKbElExpr, hasKbElEscape } from './kiao-expr-lang';
import { parseTempMd } from './template-lang-parser';
import type { TemplateCollectionV0 } from './model';

type Fields = Record<string, unknown>;
export type TemplateClip =
    | { kind: 'board'; board: Fields; workflows: Fields[]; flowNodes: Fields[] }
    | { kind: 'workflow'; clipboard: Fields }
    | { kind: 'nodes'; flowNodes: Fields[] };

const clipObject = (value: unknown): Fields | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null;

export interface TemplateBatchField {
    id: string;
    label: string;
    template: TemplateCollectionV0;
    markdown: boolean;
}

export interface TemplateBatchGroup {
    id: string;
    title: string;
    titleField?: string;
    fields: TemplateBatchField[];
}

export const flowNodeBodyTemplate = (body: string, multiPart: boolean): TemplateCollectionV0 => {
    if (!multiPart) {
        return { rootTemplate: { id: 'root', textTemplate: body }, subTemplates: [] };
    }
    const { rootTemplate, subTemplates } = parseTempMd(body, { fallbackToRoot: true });
    return { rootTemplate, subTemplates };
};

interface FieldSpec {
    path: readonly string[];
    label: string;
    kind?: 'markdown' | 'description';
}

const TITLE: FieldSpec = { path: ['title'], label: 'Title' };
const TAGS: FieldSpec = { path: ['tags', '*'], label: 'Tag' };
const WORKFLOW_NAME: FieldSpec = { path: ['name'], label: 'Workflow name' };
const WORKFLOW_FIELDS: FieldSpec[] = [
    WORKFLOW_NAME,
    { path: ['workflowFolder'], label: 'Workflow folder' },
    { path: ['files', '*'], label: 'Workflow file' },
];

const TASK_FIELDS: FieldSpec[] = [
    { path: ['body'], label: 'Description', kind: 'description' },
    { path: ['criteria', '*', 'text'], label: 'Success criterion' },
    { path: ['settings', 'folder'], label: 'Task folder' },
];

const NODE_FIELDS: Record<string, FieldSpec[] | undefined> = {
    ai: TASK_FIELDS,
    human: TASK_FIELDS,
    hybrid: TASK_FIELDS,
    note: [{ path: ['note'], label: 'Note', kind: 'markdown' }],
    role: [
        { path: ['description'], label: 'Description' },
        { path: ['people', '*'], label: 'Person' },
    ],
};

interface TextTarget {
    value: string;
    write: (replacement: string) => void;
}

/** Follow declared fields only. An asterisk selects the entries of an array. */
const textAt = (source: unknown, [key, ...rest]: readonly string[]): TextTarget[] => {
    const entry = (value: unknown, write: TextTarget['write']): TextTarget[] =>
        rest.length ? textAt(value, rest) : typeof value === 'string' ? [{ value, write }] : [];

    if (key === '*') {
        return Array.isArray(source)
            ? source.flatMap((value, index) =>
                  entry(value, (replacement) => {
                      source[index] = replacement;
                  }),
              )
            : [];
    }
    const record = clipObject(source);
    return record
        ? entry(record[key], (replacement) => {
              record[key] = replacement;
          })
        : [];
};

export const prepareClipboardTemplates = <T extends TemplateClip>(
    source: T,
    typeOf: (node: Record<string, unknown>) => string,
) => {
    const clip = structuredClone(source);
    const groups: TemplateBatchGroup[] = [];
    const writes = new Map<string, TextTarget['write']>();
    let needsForm = false;

    const addGroup = (
        id: string,
        title: string,
        record: Record<string, unknown>,
        specs: FieldSpec[],
        titleSpec?: FieldSpec,
    ) => {
        const group: TemplateBatchGroup = { id, title, fields: [] };
        for (const spec of specs) {
            const multiPart = spec.kind === 'description' && record.multiPartTemplate === true;
            const targets = textAt(record, spec.path);
            if (multiPart && record.body == null) {
                targets.push({
                    value: '',
                    write: (body) => {
                        record.body = body;
                    },
                });
            }
            for (const { value, write } of targets) {
                const hasVariables = extractKbElExpr(value).length > 0;
                if (!multiPart && !hasVariables && !hasKbElEscape(value)) continue;

                needsForm ||= multiPart || hasVariables;
                const fieldId = `${id}-${group.fields.length}`;
                if (spec === titleSpec) group.titleField = fieldId;
                group.fields.push({
                    id: fieldId,
                    label: spec.label,
                    markdown: spec.kind !== undefined,
                    template: flowNodeBodyTemplate(value, multiPart),
                });
                writes.set(fieldId, (text) => {
                    write(text);
                    if (multiPart) record.multiPartTemplate = false;
                });
            }
        }
        groups.push(group);
    };

    const addNode = (value: unknown, index: number) => {
        const node = clipObject(value);
        if (!node) return;
        const type = typeOf(node);
        const title = type === 'note' ? 'Note' : typeof node.title === 'string' ? node.title : '';
        addGroup(
            `node-${index}`,
            title,
            node,
            [
                ...(type === 'note' ? [] : [TITLE]),
                ...(['note', 'role', 'value'].includes(type) ? [] : [TAGS]),
                ...(NODE_FIELDS[type] ?? []),
            ],
            TITLE,
        );
    };

    if (clip.kind === 'board') {
        addGroup(
            'board',
            String(clip.board.name ?? ''),
            clip.board,
            [
                WORKFLOW_NAME,
                { path: ['boardFolder'], label: 'Board folder' },
                { path: ['files', '*'], label: 'Board file' },
            ],
            WORKFLOW_NAME,
        );
        clip.workflows.forEach((w, i) =>
            addGroup(`workflow-${i}`, String(w.name ?? ''), w, WORKFLOW_FIELDS, WORKFLOW_NAME),
        );
        clip.flowNodes.forEach(addNode);
    } else if (clip.kind === 'workflow') {
        const workflow = clipObject(clip.clipboard.workflow);
        if (workflow) {
            const name = typeof workflow.name === 'string' ? workflow.name : '';
            addGroup('workflow', name || 'Untitled workflow', workflow, WORKFLOW_FIELDS, WORKFLOW_NAME);
        }
        if (Array.isArray(clip.clipboard.flowNodes)) clip.clipboard.flowNodes.forEach(addNode);
    } else {
        clip.flowNodes.forEach(addNode);
    }

    return {
        groups,
        needsForm,
        apply: (values: Record<string, string>): T => {
            for (const [id, write] of writes) write(values[id]);
            return clip;
        },
    };
};
