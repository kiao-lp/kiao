import type { Root, RootContent } from 'mdast';
import type { VFile } from 'vfile';

export const MARKDOWN_TABLE_SOURCE_ATTRIBUTE = 'data-markdown-table-source';
export const MARKDOWN_COLUMN_WIDTHS_ATTRIBUTE = 'data-markdown-column-widths';
export const MARKDOWN_COLUMN_WIDTHS_SELECTOR = `colgroup[${MARKDOWN_COLUMN_WIDTHS_ATTRIBUTE}]`;
export const MARKDOWN_COLUMN_HANDLE_SELECTOR = '.markdown-column-resize-handle';
export const MARKDOWN_TABLE_CONTROLS_SELECTOR = `${MARKDOWN_COLUMN_HANDLE_SELECTOR}, ${MARKDOWN_COLUMN_WIDTHS_SELECTOR}`;

/** Identify GFM tables and key their temporary widths to the table's source. */
export const remarkMarkdownTables = () => (tree: Root, file: VFile): void => {
    const source = String(file);
    const visit = (node: Root | RootContent) => {
        if (node.type === 'table') {
            const start = node.position?.start.offset;
            const end = node.position?.end.offset;
            if (start !== undefined && end !== undefined) {
                node.data = { ...node.data, hProperties: {
                    ...node.data?.hProperties,
                    [MARKDOWN_TABLE_SOURCE_ATTRIBUTE]: source.slice(start, end),
                } };
            }
        } else if ('children' in node) {
            node.children.forEach(visit);
        }
    };
    visit(tree);
};
