import { describe, expect, it } from 'vitest';
import { boardMarkdown, readDrawing } from './drawing';
import { boardArrows, boardScene, cardBox } from './scene';

const group = { id: 'review', name: 'Review' };
const nodes = [
    { id: 'choice', type: 'exclusive-gateway', workflow: 'review', title: 'Approved?', spot: { x: 10, y: 50 },
        onSuccess: { flowNodes: ['accept', 'reject'] }, branchLabels: { accept: 'Yes', reject: 'No' } },
    { id: 'accept', title: 'Publish', size: { w: 186, h: 72 }, spot: { x: 400, y: 10 } },
    { id: 'reject', title: 'Revise', type: 'ai', workflow: 'review', spot: { x: 400, y: 202 } },
];
const sample = { flowNodes: nodes, workflows: [group] };

describe('Hybridflow illustrations', () => {
    it('preserves the Kiao Ready symbol and its activation in a drawing', () => {
        const board = readDrawing(JSON.stringify({ flowNodes: [
            { id: 'on', type: 'kiao-ready', enabled: true },
            { id: 'off', type: 'kiao-ready' },
        ] }));
        const boxes = new Map(board.flowNodes.map((n, i) => [n.id, cardBox(n, { x: i * 200, y: 0 })]));
        const copy = readDrawing(boardMarkdown(board, boxes).split('\n').slice(1, -1).join('\n'));
        expect(copy.flowNodes.map(n => n.enabled)).toEqual([true, false]);
        expect(boardScene(copy, boxes, [], new Map()).nodes.map(n => n.shape)).toEqual(['event', 'event']);
    });

    it.each(['curves', 'straight', 'lanes'])('keeps the group, sizes and named branches in %s', linkStyle => {
        const board = readDrawing(JSON.stringify({ ...sample, linkStyle }));
        const boxes = new Map(board.flowNodes.map(n => [n.id, cardBox(n, n.spot!, 83)]));
        const scene = boardScene(board, boxes, boardArrows(board.flowNodes), new Map());
        expect(scene.nodes.map(n => n.shape)).toEqual(['diamond', 'rect', 'rect']);
        expect(scene.nodes[1].box).toEqual({ x: 408, y: 18, w: 186, h: 72 });
        expect(scene.groups).toEqual([{ ...group, rect: { x: 2, y: 26, w: 643, h: 283 } }]);
        expect(scene.view.x).toBeLessThan(2);
        expect(scene.arrows.map(a => a.to)).toEqual(['accept', 'reject']);
        expect(scene.labels.map(label => label.text)).toEqual(['Yes', 'No']);
        const markdown = boardMarkdown(board, boxes);
        const copy = readDrawing(markdown.split('\n').slice(1, -1).join('\n'));
        expect(copy.linkStyle).toEqual(linkStyle);
        expect(copy.flowNodes[0].branchLabels).toEqual(nodes[0].branchLabels);
        expect(copy.flowNodes[2].size?.h).toBe(83);
    });

    it.each(['curves', 'straight', 'lanes'])('keeps type errors on %s arrows in a board illustration', linkStyle => {
        const board = readDrawing(JSON.stringify({ linkStyle, flowNodes: [
            { id: 'first', type: 'value', valueType: 'json-schema', spot: { x: 100, y: 0 } },
            { id: 'second', type: 'value', valueType: 'json-schema', spot: { x: 400, y: 0 } },
            { id: 'start', type: 'start', outputType: 'first', spot: { x: 0, y: 220 }, onSuccess: { flowNode: 'wait' } },
            { id: 'wait', type: 'scheduler', inputType: 'second', spot: { x: 320, y: 220 }, onSuccess: { flowNode: 'end' } },
            { id: 'end', type: 'end', inputType: 'second', spot: { x: 640, y: 220 } },
        ] }));
        const boxes = new Map(board.flowNodes.map(n => [n.id, cardBox(n, n.spot!)]));
        const copy = readDrawing(boardMarkdown(board, boxes).split('\n').slice(1, -1).join('\n'));
        const scene = boardScene(copy, boxes, boardArrows(copy.flowNodes), new Map());
        expect(scene.arrows.map(a => a.typeMismatch)).toEqual([true, false]);
        expect(scene.schemaLinks).toHaveLength(2);
        const markdown = boardMarkdown({ ...board, showSchemaLinks: false }, boxes);
        const hidden = readDrawing(markdown.split('\n').slice(1, -1).join('\n'));
        const withoutLinks = boardScene(hidden, boxes, boardArrows(hidden.flowNodes), new Map());
        expect(withoutLinks.schemaLinks).toEqual([]);
        expect(withoutLinks.arrows).toEqual(scene.arrows);
        delete copy.flowNodes[2].outputType;
        expect(boardArrows(copy.flowNodes)[0].typeMismatch).toBe(false);
    });

    it('copies only visible targets and drawing fields, including when labels contain Markdown', () => {
        const board = readDrawing(JSON.stringify(sample));
        board.flowNodes.pop();
        Object.assign(board.flowNodes[0], { title: 'A ``` B', settings: { agent: 'private' }, chat: 'private', routes: [{ condition: 'private' }] });
        Object.assign(board.flowNodes[1], { body: 'private', output: 'private', value: 'private' });
        Object.assign(board.workflows[0], { description: 'private', values: { name: 'private' } });
        board.workflows.push({ id: 'hidden', name: 'private' });
        const boxes = new Map(board.flowNodes.map(n => [n.id, cardBox(n, n.spot!)]));
        const markdown = boardMarkdown(board, boxes);
        expect(markdown).not.toMatch(/private|reject|hidden|routes|chat|settings/);
        const copy = readDrawing(markdown.split('\n').slice(1, -1).join('\n'));
        expect(copy.flowNodes[0].title).toBe('A ``` B');
        expect(copy.flowNodes[0].branchLabels).toEqual({ accept: 'Yes' });
    });

    it.each([
        ['invalid JSON', '{', /Check the Hybridflow JSON/],
        ['empty board', { flowNodes: [] }, /at least one/],
        ['unsafe id', { flowNodes: [{ id: 'url(https://example.com/asset)' }] }, /plain identifier/],
        ['invalid text', { flowNodes: [{ id: 't', title: 'A\u0000B' }] }, /invalid XML/],
        ['invalid limiter', { flowNodes: [{ id: 't', type: 'limiter', remainingPasses: -2 }] }, /remainingPasses/],
        ['invalid role', { flowNodes: [{ id: 't', type: 'role', roleKind: 'robot' }] }, /roleKind/],
        ['duplicate id', { flowNodes: [nodes[1], nodes[1]] }, /Duplicate card/],
        ['missing group', { flowNodes: nodes }, /Unknown workflow/],
        ['missing target', { ...sample, flowNodes: [nodes[0]] }, /missing card/],
        ['invalid size', { flowNodes: [{ id: 't', size: { w: 120, h: -1 } }] }, /positive/],
        ['invalid position', { flowNodes: [{ id: 't', spot: { x: 4 } }] }, /coordinates/],
        ['unknown type', { flowNodes: [{ id: 't', type: 'constructor' }] }, /Unknown card type/],
        ['invalid status preference', { ...sample, showStatuses: 'false' }, /showStatuses/],
        ['invalid agent preference', { ...sample, showAgents: null }, /showAgents/],
        ['invalid schema link preference', { ...sample, showSchemaLinks: 0 }, /showSchemaLinks/],
        ['non-text agent label', { flowNodes: [{ id: 't', type: 'ai', agentLabel: {} }] }, /Use text for agentLabel/],
        ['agent label on a human card', { flowNodes: [{ id: 't', type: 'human', agentLabel: 'Reviewer' }] }, /only on an AI card/],
        ['unknown link style', { ...sample, linkStyle: 'invalid' }, /linkStyle/],
        ['task instructions', { flowNodes: [{ id: 't', body: 'private' }] }, /drawing fields/],
        ['script', { flowNodes: [{ id: 't', type: 'system-script', script: 'private' }] }, /drawing fields/],
        ['unknown successor label', { flowNodes: [{ id: 't', branchLabels: { a: 'Yes' } }] }, /branchLabels/],
    ] as const)('reports %s', (_, source, message) => {
        expect(() => readDrawing(typeof source === 'string' ? source : JSON.stringify(source))).toThrow(message);
    });
});
