import { TemplateCollectionV0 } from './model';
import { extractKbElExpr, kbElExprParse } from './kiao-expr-lang';

export interface RenderNode {
    type: 'group' | 'field';
    key: string;
    token: string;
    isEnabled?: boolean;
    hasDefault?: boolean;
    children?: RenderNode[];
    /** Optional: tracks which template this node originates from */
    sourceTemplateId?: string;
}

export const collectRenderNodes = (
    textTemplate: string,
    templateCollection: TemplateCollectionV0,
    enabledMap: Record<string, boolean>,
    seenKeys: Set<string>,
    sourceTemplateId?: string,
    onField?: (key: string, token: string) => void,
): RenderNode[] => {
    const tokens = extractKbElExpr(textTemplate);
    const nodes: RenderNode[] = [];

    for (const token of tokens) {
        const { key } = kbElExprParse(token);
        const subTemplate = templateCollection.subTemplates.find(t => t.id === key);
        if (!subTemplate) onField?.(key, token);

        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        if (subTemplate) {
            const hasDefault = subTemplate.defaultText !== undefined && subTemplate.defaultText !== null;
            const isEnabled = !hasDefault || enabledMap[key] === true;
            const children = collectRenderNodes(
                isEnabled ? subTemplate.textTemplate : subTemplate.defaultText ?? '',
                templateCollection, enabledMap, seenKeys, sourceTemplateId, onField,
            );

            nodes.push({
                type: 'group',
                key,
                token,
                isEnabled,
                hasDefault,
                children,
                sourceTemplateId
            });
        } else {
            nodes.push({
                type: 'field',
                key,
                token,
                sourceTemplateId
            });
        }
    }
    return nodes;
};

/**
 * Collect render nodes from multiple templates, deduplicating variables by key
 * across all templates. Variables with the same key are shared.
 */
export const collectRenderNodesFromAll = (
    templates: TemplateCollectionV0[],
    enabledMap: Record<string, boolean>
): RenderNode[] => {
    const seenKeys = new Set<string>();
    const allNodes: RenderNode[] = [];

    for (const template of templates) {
        const templateId = template.rootTemplate.id || template.name || 'unnamed';
        const nodes = collectRenderNodes(
            template.rootTemplate.textTemplate,
            template,
            enabledMap,
            seenKeys,
            templateId
        );
        allNodes.push(...nodes);
    }

    return allNodes;
};
