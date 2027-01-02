import { render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { generateKiaoDiagramMarkdown, generateStaticMarkdown } from '@kiao-dashboard-core';
import { FLOW_NODE_TYPE_LABELS } from '@kiao-dashboard-kit/board-drawing';
import Hybridflow, { renderSvg } from './Hybridflow';

const fenced = (code: string) => '```hybridflow\n' + code + '\n```';
const board = (label: string) => JSON.stringify({
    flowNodes: [
        { id: 'start', type: 'start', onSuccess: { flowNode: 'route' } },
        { id: 'route', type: 'exclusive-gateway', onSuccess: { flowNodes: ['publish', 'change'] },
            branchLabels: { publish: label, change: 'No' } },
        { id: 'publish', title: 'Publish', type: 'hybrid', spot: { x: 600, y: 20 } },
        { id: 'change', title: 'Revise', type: 'ai', spot: { x: 600, y: 240 } },
    ],
});

describe('Hybridflow in Markdown', () => {
    it('updates the local picture on edits, including recovery after invalid JSON', () => {
        const view = (text: string) => <Hybridflow theme="pro-light">{text}</Hybridflow>;
        const { getByRole, rerender } = render(view(board('Yes')));
        expect(getByRole('img')).toHaveTextContent('Yes');
        rerender(view('{'));
        expect(getByRole('alert')).toHaveTextContent('Check the Hybridflow JSON');
        rerender(view(board('Approved')));
        expect(getByRole('img')).toHaveTextContent('Approved');
        expect(getByRole('img')).not.toHaveTextContent('Yes');
    });

    it.each([
        ['by default', {}, true, true, true],
        ['with statuses hidden', { showStatuses: false }, false, true, true],
        ['with agents hidden', { showAgents: false }, true, false, true],
        ['with schema links hidden', { showSchemaLinks: false }, true, true, false],
    ] as const)('applies display preferences %s to the preview and export', async (_, display, statuses, agents, schemaLinks) => {
        const source = JSON.stringify({ ...display, flowNodes: [
            { id: 'review', title: 'Review', type: 'ai', agentLabel: 'Proofreader', status: 'done',
                outputType: 'schema', onSuccess: { flowNode: 'publish' } },
            { id: 'publish', title: 'Publish', type: 'system-script', status: 'draft' },
            { id: 'schema', type: 'value', valueType: 'json-schema' },
        ] });
        const { getByRole } = render(<Hybridflow theme="pro-light">{source}</Hybridflow>);
        const exported = new DOMParser().parseFromString(await renderSvg(source, 'pro-light'), 'image/svg+xml');
        for (const svg of [getByRole('img'), exported.documentElement]) {
            const ai = svg.querySelector('[data-card="review"]')!;
            const script = svg.querySelector('[data-card="publish"]')!;
            expect(Array.from(ai.querySelectorAll('text')).some(text => text.textContent === 'Done')).toBe(statuses);
            expect(Array.from(script.querySelectorAll('text')).some(text => text.textContent === 'Draft')).toBe(statuses);
            const neutralBorder = svg.querySelector('[data-card="schema"] rect')?.getAttribute('stroke');
            expect(ai.querySelector('rect')?.getAttribute('stroke') === neutralBorder).toBe(!statuses);
            expect(ai.querySelector('title')?.textContent?.includes('Done')).toBe(statuses);
            expect(Array.from(ai.querySelectorAll('text')).some(text => text.textContent === 'Proofreader')).toBe(agents);
            expect(ai.querySelector('title')?.textContent?.includes('Proofreader')).toBe(agents);
            expect(!!svg.querySelector('[data-testid="schema-link"]')).toBe(schemaLinks);
            expect(svg.querySelector('[data-testid="content-link"]')).not.toBeNull();
        }
    });

    it('publishes and regenerates a diagram without requests, service data or executable text', async () => {
        const name = '<script>bad()</script> & -->';
        const markdown = fenced(board(name));
        const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
        try {
            const options = { assetFolder: 'Review.assets' };
            const published = await generateKiaoDiagramMarkdown(markdown, options);
            expect(published.failures).toEqual([]);
            expect(published.markdown).toContain('![Hybridflow board 1](Review.assets/01-hybridflow.svg)');
            expect(published.markdown).toContain('<!-- kiao:diagram');
            const svg = published.assets[0].svg;
            const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
            expect(doc.querySelector('parsererror, script, image, foreignObject, a')).toBeNull();
            expect(doc.querySelectorAll('[data-testid="branch-label"]')[0].textContent).toBe(name);
            expect(svg).not.toMatch(/url\((?!#)|var\(|href=|NaN|Infinity/);
            expect(await generateKiaoDiagramMarkdown(published.markdown, options)).toEqual(published);
            const separate = await generateStaticMarkdown(markdown, options);
            expect(separate.assets).toEqual(published.assets);
            expect(separate.markdown).toBe('![Hybridflow board 1](Review.assets/01-hybridflow.svg)');
            expect(fetch).not.toHaveBeenCalled();
        } finally {
            fetch.mockRestore();
        }
    });

    it('reports invalid JSON, preserves the authored block and skips quoted examples', async () => {
        const invalid = fenced('{');
        const markdown = invalid + '\n\n````markdown\n' + fenced(board('Yes')) + '\n````';
        const published = await generateKiaoDiagramMarkdown(markdown, { assetFolder: 'assets' });
        expect(published.markdown).toBe(markdown);
        expect(published.assets).toEqual([]);
        expect(published.failures).toMatchObject([{ position: 1, language: 'hybridflow' }]);
    });

    it('distinguishes both Kiao Ready states in an exported diagram', async () => {
        const source = JSON.stringify({ flowNodes: [
            { type: 'kiao-ready', id: 'off' },
            { type: 'kiao-ready', id: 'on', enabled: true },
        ] });
        const doc = new DOMParser().parseFromString(await renderSvg(source, 'pro-dark'), 'image/svg+xml');
        expect(doc.querySelector('[data-card="off"] title')?.textContent).toBe('Kiao Ready · Disabled · Ready');
        expect(doc.querySelector('[data-card="on"] title')?.textContent).toBe('Kiao Ready · Enabled · Ready');
        expect(doc.querySelector('[data-card="off"] circle')?.hasAttribute('stroke-dasharray')).toBe(true);
        expect(doc.querySelector('[data-card="on"] circle')?.hasAttribute('stroke-dasharray')).toBe(false);
    });

    it('draws all card types and schema relations using only SVG elements', async () => {
        const flowNodes = Object.keys(FLOW_NODE_TYPE_LABELS).map(type => ({
            type, id: type, title: 'A long title that can wrap across lines',
            ...(type === 'note' && { note: 'Plain text\n![do not fetch](https://example.com/note)' }),
            ...(type === 'ai' && { outputType: 'value', onSuccess: { flowNode: 'end', mode: 'continue' } }),
            ...(type === 'value' && { valueType: 'json-schema' }),
            ...(type === 'limiter' && { remainingPasses: 5, onSuccess: { flowNodes: ['hybrid', 'shutdown'] } }),
        }));
        const source = JSON.stringify({ flowNodes: [...flowNodes, { type: 'role', id: 'agent', roleKind: 'agent' }] });
        const svg = await renderSvg(source, 'pro-dark');
        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        expect(doc.querySelectorAll('[data-card]')).toHaveLength(flowNodes.length + 1);
        expect(doc.querySelectorAll('[data-testid="schema-link"]')).toHaveLength(1);
        expect(doc.querySelectorAll('image, a, foreignObject')).toHaveLength(0);
        expect(doc.querySelector('[data-type="limiter"] text')?.textContent).toBe('5');
        expect(doc.querySelector('[data-testid="branch-label"]')?.textContent).toBe('>0');
    });
});
