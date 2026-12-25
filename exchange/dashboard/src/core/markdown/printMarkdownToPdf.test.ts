import { describe, it, expect, vi, afterEach } from 'vitest';
import { printMarkdownToPdf, type PrintPdfOptions } from './printMarkdownToPdf';

// Print stylesheet for diagrams.
const exportedHtml = async (content: HTMLElement, options: Partial<PrintPdfOptions> = {}): Promise<string> => {
    const chunks: string[] = [];
    const fakeWindow = {
        document: {
            write: (html: string) => { chunks.push(html); },
            close: () => {},
            querySelectorAll: () => [],
        },
        print: () => {},
    };
    const open = vi.spyOn(window, 'open').mockReturnValue(fakeWindow as any);
    try {
        await printMarkdownToPdf(content, { title: 'Test', ...options });
    } finally {
        open.mockRestore();
    }
    return chunks.join('');
};

const printStyles = (html: string): string =>
    html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

const svgRule = (style: string): string =>
    style.match(/(^|\n)svg \{[^}]*\}/)?.[0] ?? '';

it('prints the authored table without temporary preview column widths', async () => {
    const content = document.createElement('div');
    content.innerHTML = '<table><colgroup data-markdown-column-widths><col style="width: 35%"></colgroup>'
        + '<thead><tr><th>Title<button>Resize column</button></th><th>Details</th></tr></thead></table>'
        + '<table><colgroup><col style="width: 100px"></colgroup><tbody><tr><td>HTML</td></tr></tbody></table>';

    const html = await exportedHtml(content);
    expect(html).toContain('<th>Title</th><th>Details</th>');
    expect(html).toContain('<col style="width: 100px">');
    expect(html).not.toContain('data-markdown-column-widths');
    expect(html).not.toContain('width: 35%');
});

describe('printMarkdownToPdf — a diagram on paper', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('centers a rendered diagram narrower than the page', async () => {
        const content = document.createElement('div');
        content.innerHTML = '<h1>Title</h1><p>An intro.</p>'
            + '<div class="mermaid"><svg width="200" height="100"></svg></div>';

        const rule = svgRule(printStyles(await exportedHtml(content)));

        expect(rule, 'the print stylesheet has a standalone svg rule').not.toBe('');
        expect(rule).toContain('display: block');
        expect(rule).toMatch(/margin:[^;]*auto[^;]*;/);
    });

    it('still centers a diagram carried as an image', async () => {
        const content = document.createElement('div');
        content.innerHTML = '<h1>Title</h1><p>An intro.</p>';

        const style = printStyles(await exportedHtml(content));
        const rule = style.match(/(^|\n)img \{[^}]*\}/)?.[0] ?? '';

        expect(rule, 'the print stylesheet has a standalone img rule').not.toBe('');
        expect(rule).toMatch(/margin:[^;]*auto[^;]*;/);
    });
});

describe('printMarkdownToPdf — a unified diagram on paper', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    const styleOf = async (): Promise<string> => {
        const content = document.createElement('div');
        content.innerHTML = '<h1>Title</h1><p>An intro.</p>';
        return printStyles(await exportedHtml(content));
    };

    it('frames a diagram block on the white page', async () => {
        const style = await styleOf();
        expect(style).toContain('.code-block-wrapper.diagram-block');
        expect(style).toMatch(/\.code-block-wrapper\.diagram-block \{[^}]*background: white[^}]*\}/);
        expect(style).toMatch(/\.code-block-wrapper\.diagram-block \{[^}]*border: 1px solid[^}]*\}/);
    });

    it('lifts the code styling off the fence a diagram sits in', async () => {
        const style = await styleOf();
        expect(style).toContain('pre:has(> .code-block-wrapper.diagram-block)');
    });

    it('draws archdia on the print page with the unified box look', async () => {
        const style = await styleOf();
        expect(style).toContain('--diagram-box-fill: #e8eaf0;');
        expect(style).toMatch(/\.archdia-svg \{[^}]*--archdia-bg: var\(--bg\)[^}]*\}/);
        expect(style).toMatch(/\.archdia-svg \{[^}]*--archdia-box-border: var\(--muted\)[^}]*\}/);
    });

    it('gives mermaid the shared radius and line-text size', async () => {
        const style = await styleOf();
        expect(style).toMatch(/\.mermaid svg rect \{[^}]*rx: 8px[^}]*\}/);
        expect(style).toContain('.mermaid svg .messageText');
        expect(style).toMatch(/\.labelText \{[^}]*font-size: 14px !important[^}]*\}/);
    });
});

describe('printMarkdownToPdf — a table on paper', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    const tableRule = (style: string): string =>
        style.match(/(^|\n)table \{[^}]*\}/)?.[0] ?? '';

    const styleOf = async (keepTablesOnOnePage: boolean): Promise<string> => {
        const content = document.createElement('div');
        content.innerHTML = '<h2>Sorties</h2><p>Une ligne.</p>'
            + '<table><thead><tr><th>Date</th><th>Lieu</th></tr></thead><tbody><tr><td>12/12</td><td>Lyon</td></tr></tbody></table>';
        return printStyles(await exportedHtml(content, { keepTablesOnOnePage }));
    };

    it('lets a long table continue on the next page by default', async () => {
        const style = await styleOf(false);
        expect(tableRule(style), 'the print stylesheet has a table rule').not.toBe('');
        expect(tableRule(style)).toContain('break-inside: auto');
        expect(tableRule(style)).not.toContain('break-inside: avoid');
    });

    it('holds each table on its page on request', async () => {
        const rule = tableRule(await styleOf(true));
        expect(rule).toContain('page-break-inside: avoid');
        expect(rule).toContain('break-inside: avoid');
    });

    it('lets the section carrying a table break with it, by default', async () => {
        const style = await styleOf(false);
        expect(style).toContain('.pdf-section {');
        expect(style).toMatch(/\.pdf-section:has\(table\) \{[^}]*break-inside: auto[^}]*\}/);
    });

    it('keeps a whole heading section together when tables stay whole', async () => {
        expect(await styleOf(true)).not.toContain('.pdf-section:has(table)');
    });
});
