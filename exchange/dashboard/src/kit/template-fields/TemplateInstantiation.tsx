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
    /** Receives the completed Markdown. */
    onInstantiate: (text: string) => void;
}

const TemplateFields: React.FC<{
    nodes: RenderNode[];
    onToggle: (key: string, enabled: boolean) => void;
}> = ({ nodes, onToggle }) => (
    <>
        {nodes.map(node => (node.type === 'group' ? (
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
                    <TemplateFields nodes={node.children} onToggle={onToggle} />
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
    copyText?: string;
}> = ({ heap, setHeap, fields, preview, onInstantiate, copyText }) => (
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
                    {copyText !== undefined && (
                        <Button onClick={() => navigator.clipboard.writeText(copyText)}>
                            Copy
                        </Button>
                    )}
                </div>
            </HeapContext.Provider>
        </ConfigValuesProvider>
    </div>
);

/**
 * Previews a document template with the shared answers from GlobalTemplateStore.
 * Instantiate and Copy both use the Markdown source of the preview.
 */
export const TemplateInstantiation: React.FC<TemplateInstantiationProps> = ({ template, onInstantiate }) => {
    const { heap, setHeap, enabledMap, setEnabledMap } = useGlobalTemplateStore();

    const nodes = useMemo(
        () => collectRenderNodesFromAll([template], enabledMap),
        [template, enabledMap],
    );

    const result = useMemo(
        () => instantiateTemplate(heap, template, enabledMap),
        [heap, template, enabledMap],
    );

    return (
        <InstantiationLayout
            heap={heap}
            setHeap={setHeap}
            fields={nodes.length > 0 && (
                <TemplateFields
                    nodes={nodes}
                    onToggle={(key, enabled) => setEnabledMap(prev => ({ ...prev, [key]: enabled }))}
                />
            )}
            preview={<ConfiguredMarkdown showCopyHtml>{result}</ConfiguredMarkdown>}
            onInstantiate={() => onInstantiate(result)}
            copyText={result}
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
