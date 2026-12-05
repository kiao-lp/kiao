import type { TemplateBatchGroup } from 'kiao-worker/template-lang';
export type { TemplateBatchGroup, TemplateBatchField } from 'kiao-worker/template-lang';
import React, { useMemo, useState } from 'react';
import { Button, Checkbox } from 'antd';
import { ConfiguredMarkdown } from '@kiao-dashboard-core';
import {
    collectRenderNodesFromAll, collectRenderNodes, instantiateTemplate, kbElExprParse, KiaoElHeap, RenderNode,
    TemplateCollectionV0,
} from '@kiao-dashboard-kit/template-lang';
import { ConfigValuesProvider } from './ConfigValues-ctx';
import { HeapContext, ValueField } from './ValueField';
import { useGlobalTemplateStore } from './GlobalTemplateStore';
import styles from './TemplateInstantiation.module.css';

export interface TemplateInstantiationProps {
    /** The template being instantiated. */
    template: TemplateCollectionV0;
    /**
     * The values the caller fills itself, merged over the shared answers on the way to the
     * preview. For example, a task can supply its existing title and description.
     * Bound values need no input and are omitted from the shared answers.
     */
    bound?: KiaoElHeap;
    /** Receives the completed Markdown. */
    onInstantiate: (text: string) => void;
    /** Hide Copy when the caller already handles the result. */
    copyDisabled?: boolean;
}

/**
 * A template's variables, and the checkboxes its optional sections are. The keys the caller
 * bound are not drawn: a box holding the description that is on screen behind the panel is a
 * question nobody was asked.
 */
const TemplateFields: React.FC<{
    nodes: RenderNode[];
    hidden: Set<string>;
    onToggle: (key: string, enabled: boolean) => void;
}> = ({ nodes, hidden, onToggle }) => (
    <>
        {nodes.filter(node => !hidden.has(node.key)).map(node => (node.type === 'group' ? (
            <div key={node.token} className={styles.templateGroup}>
                {node.hasDefault ? (
                    <Checkbox
                        checked={node.isEnabled}
                        onChange={event => onToggle(node.key, event.target.checked)}
                    >
                        {node.key}
                    </Checkbox>
                ) : (
                    <div className={styles.templateSection}>{node.key}</div>
                )}
                {node.children && (
                    <TemplateFields nodes={node.children} hidden={hidden} onToggle={onToggle} />
                )}
            </div>
        ) : (
            <ValueField key={node.token} kbElExpr={node.token} />
        )))}
    </>
);

const InstantiationLayout: React.FC<{
    heap: KiaoElHeap;
    setHeap: React.Dispatch<React.SetStateAction<KiaoElHeap>>;
    fields?: React.ReactNode;
    preview: React.ReactNode;
    onInstantiate: () => void;
    copy?: { text: string; disabled?: boolean };
}> = ({ heap, setHeap, fields, preview, onInstantiate, copy }) => (
    <div className={styles.instantiateBody} data-testid="template-instantiation">
        <ConfigValuesProvider>
            <HeapContext.Provider value={[heap, setHeap]}>
                <div className={styles.instantiatePanes}>
                    {fields && <div className={styles.templateFields}>{fields}</div>}
                    <div className={styles.templatePreview} data-testid="template-preview">
                        {preview}
                    </div>
                </div>
                <div className={styles.instantiateFooter}>
                    <Button type="primary" onClick={onInstantiate} data-testid="instantiate-confirm">
                        Instantiate
                    </Button>
                    {copy && (
                        <Button disabled={copy.disabled} onClick={() => navigator.clipboard.writeText(copy.text)}>
                            Copy
                        </Button>
                    )}
                </div>
            </HeapContext.Provider>
        </ConfigValuesProvider>
    </div>
);

/**
 * Instantiating a template: answer what it asks on the left, read what it makes on the right,
 * and Instantiate hands the text over — or Copy takes it to the clipboard.
 *
 * Used for template previews and applying a template to one task description.
 *
 * Templates are always markdown, so the preview is always rendered markdown — there is no
 * source view to switch to. What Instantiate hands over is the markdown source it was rendered
 * from.
 *
 * **The answers are the application's, not this panel's.** They are held in the same store
 * whichever template fills (`GlobalTemplateStore`), so a value typed here is the value the next
 * instantiation opens with, wherever it is asked for. What is *not* shared is what the caller
 * bound: merged in on the way to the preview and left out of the store.
 */
export const TemplateInstantiation: React.FC<TemplateInstantiationProps> = ({
    template, bound, onInstantiate, copyDisabled,
}) => {
    const { heap, setHeap, enabledMap, setEnabledMap } = useGlobalTemplateStore();

    const nodes = useMemo(
        () => collectRenderNodesFromAll([template], enabledMap),
        [template, enabledMap],
    );

    const hidden = useMemo(() => new Set(Object.keys(bound ?? {})), [bound]);

    const filled = useMemo((): KiaoElHeap => ({ ...heap, ...bound }), [heap, bound]);

    const result = useMemo(
        () => instantiateTemplate(filled, template, enabledMap),
        [filled, template, enabledMap],
    );

    return (
        <InstantiationLayout
            heap={heap}
            setHeap={setHeap}
            fields={nodes.some(node => !hidden.has(node.key)) && (
                <TemplateFields
                    nodes={nodes}
                    hidden={hidden}
                    onToggle={(key, enabled) => setEnabledMap(prev => ({ ...prev, [key]: enabled }))}
                />
            )}
            preview={<ConfiguredMarkdown showCopyHtml>{result}</ConfiguredMarkdown>}
            onInstantiate={() => onInstantiate(result)}
            copy={{ text: result, disabled: copyDisabled }}
        />
    );
};

const optionNodes = (nodes: RenderNode[]): RenderNode[] =>
    nodes.filter(node => node.type === 'group')
        .map(node => ({ ...node, children: optionNodes(node.children ?? []) }))
        .filter(node => node.hasDefault || node.children.length > 0);

const fieldPriority = (token: string): number => {
    // A declaration determines the editor even when a shorthand use occurs earlier.
    const { type, field, defaultValue } = kbElExprParse(token);
    return (type ? 4 : 0) + (field === 'value' ? 2 : 0) + (defaultValue !== undefined ? 1 : 0);
};

const NO_HIDDEN_FIELDS = new Set<string>();

/** Each field owns its sections. The answers are shared across all fields. */
export const TemplateBatchInstantiation: React.FC<{
    groups: TemplateBatchGroup[];
    onInstantiate: (result: Record<string, string>) => void;
}> = ({ groups, onInstantiate }) => {
    const { heap, setHeap } = useGlobalTemplateStore();
    const [sections, setSections] = useState<Record<string, Record<string, boolean>>>({});

    const { inputs, options } = useMemo(() => {
        const inputs = new Map<string, string>();
        const options = new Map<string, RenderNode[]>();
        for (const { fields } of groups) {
            for (const { id, template } of fields) {
                const nodes = collectRenderNodes(
                    template.rootTemplate.textTemplate, template, sections[id] ?? {}, new Set(), undefined,
                    (key, token) => {
                        const held = inputs.get(key);
                        if (held === undefined || fieldPriority(token) > fieldPriority(held)) inputs.set(key, token);
                    },
                );
                const toggles = optionNodes(nodes);
                if (toggles.length) options.set(id, toggles);
            }
        }
        return { inputs, options };
    }, [groups, sections]);

    const result = useMemo(() => Object.fromEntries(groups.flatMap(({ fields }) =>
        fields.map(({ id, template }) => [id, instantiateTemplate(heap, template, sections[id] ?? {})]),
    )), [groups, heap, sections]);
    const titleOf = (group: TemplateBatchGroup) =>
        (group.titleField ? result[group.titleField] : group.title) || 'Untitled';

    return (
        <InstantiationLayout
            heap={heap}
            setHeap={setHeap}
            fields={(inputs.size > 0 || options.size > 0) && (
                <>
                    {Array.from(inputs, ([key, token]) => <ValueField key={key} kbElExpr={token} />)}
                    {groups.flatMap(group => group.fields.map(({ id, label }) => {
                        const nodes = options.get(id);
                        return nodes && (
                            <fieldset key={id} className={styles.templateOptions}>
                                <legend>{titleOf(group)} · {label}</legend>
                                <TemplateFields
                                    nodes={nodes}
                                    hidden={NO_HIDDEN_FIELDS}
                                    onToggle={(key, enabled) => setSections(prev => ({
                                        ...prev, [id]: { ...prev[id], [key]: enabled },
                                    }))}
                                />
                            </fieldset>
                        );
                    }))}
                </>
            )}
            preview={groups.map(group => (
                <section key={group.id} className={styles.previewGroup}>
                    <h3>{titleOf(group)}</h3>
                    {group.fields.filter(field => field.id !== group.titleField).map(({ id, label, markdown }) => (
                        <div key={id}>
                            <h4>{label}</h4>
                            {markdown ? <ConfiguredMarkdown>{result[id]}</ConfiguredMarkdown> : (
                                <div className={styles.previewText}>{result[id]}</div>
                            )}
                        </div>
                    ))}
                </section>
            ))}
            onInstantiate={() => onInstantiate(result)}
        />
    );
};
