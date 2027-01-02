import { describe, expect, it } from 'vitest';
import {
    arrowEnds, arrowEndsBetween, boxesInRect, canvasSize, CARD_WIDTH, cardSizeOf, cardWidthOf, chainRuns,
    COLUMN_GAP, edgeOf, edgeOfDiamond, edgeOfEllipse, nominalHeightOf, type FlowNodeSpot,
    MIN_SIZE, NOMINAL_CARD_HEIGHT, NOMINAL_DIAMOND_HEIGHT, NOMINAL_EVENT_HEIGHT, pasteSpots, ROW_GAP,
    shapeAnchor, spotsToPlace, symbolKindOf, SYMBOL_WIDTH,
} from '@kiao-dashboard-kit/board-drawing';
import cardMinima from '../../../../../testdata/hybridflow/card-minima.json';
import { noSuccess } from './flowNodeSuccess';
import { FlowNode } from './boardContent';
import { PARALLEL_GATEWAY } from './flowNodeType';

/** The geometry of the board: where a card nobody has placed goes, and where the arrow between two. */

const flowNode = (id: string, over: Partial<FlowNode> = {}): FlowNode => ({
    id,
    title: id,
    type: 'human',
    repeatable: false,
    note: '',
    value: {},
    valueType: '',
    tags: [],
    body: '',
    multiPartTemplate: false,
    criteria: [],
    complexity: null,
    settings: {},
    at: '',
    spot: null,
    size: null,
    status: 'ready',
    archived: false,
    chat: '',
    onSuccess: noSuccess(),

    workflow: '',
    ...over,
});

/** a → b, as a card says it: the id of the flow node played next. */
const chained = (id: string, to: string, spot: FlowNodeSpot | null = null): FlowNode =>
    flowNode(id, { spot, onSuccess: { flowNode: to, flowNodes: [], mode: 'end', compact: false } });

describe('reading a board as chains', () => {
    it('runs from a card nothing hands on to, along whatever it hands on to', () => {
        const runs = chainRuns([chained('a', 'b'), flowNode('c'), chained('b', 'd'), flowNode('d')]);
        expect(runs.map(run => run.map(held => held.id))).toEqual([['a', 'b', 'd'], ['c']]);
    });

    it('puts each card in one run — the first that reaches it', () => {
        const runs = chainRuns([chained('a', 'c'), chained('b', 'c'), flowNode('c')]);
        expect(runs.map(run => run.map(held => held.id))).toEqual([['a', 'c'], ['b']]);
    });

    it('ends a chain that comes back round to a card it has already read', () => {
        const runs = chainRuns([chained('a', 'b'), chained('b', 'a')]);
        expect(runs.map(run => run.map(held => held.id))).toEqual([['a', 'b']]);
    });

    it('ends a chain that names a card the board does not hold', () => {
        const runs = chainRuns([chained('a', 'gone')]);
        expect(runs.map(run => run.map(held => held.id))).toEqual([['a']]);
    });
});

describe('placing the cards that have never been placed', () => {
    it('lays a chain out as a row, left to right along it', () => {
        const spots = spotsToPlace([chained('a', 'b'), flowNode('b'), flowNode('c')]);
        expect(spots.get('a')).toEqual({ x: 0, y: 0 });
        expect(spots.get('b')).toEqual({ x: CARD_WIDTH + COLUMN_GAP, y: 0 });
        expect(spots.get('c')).toEqual({ x: 0, y: NOMINAL_CARD_HEIGHT + ROW_GAP });
    });

    it('says nothing about a card that already has a place', () => {
        const spots = spotsToPlace([flowNode('a', { spot: { x: 40, y: 40 } }), flowNode('b')]);
        expect(spots.has('a')).toBe(false);
        expect(spots.has('b')).toBe(true);
    });

    // The first card dragged out of the opening layout must not shove the other thirteen aside, and a card made.
    it('starts the new rows under everything already placed', () => {
        const spots = spotsToPlace([flowNode('a', { spot: { x: 0, y: 400 } }), flowNode('b')]);
        expect(spots.get('b')).toEqual({ x: 0, y: 400 + NOMINAL_CARD_HEIGHT + ROW_GAP });
    });

    it('starts each row at the previous bottom edge and each step after its predecessor', () => {
        const diagram = flowNode('diagram', { type: 'note', size: { w: 340 }, spot: { x: 20, y: 30 } });
        const task = { ...chained('task', 'end'), size: { w: 170, h: 74 } };
        const end = flowNode('end', { type: 'shutdown', size: { w: 80, h: 70 } });
        const note = flowNode('note', { type: 'note' });
        const spots = spotsToPlace([diagram, task, end, note], new Map([['diagram', 270]]));
        const y = 30 + 270 + ROW_GAP;
        expect([...spots]).toEqual([
            ['task', { x: 0, y }], ['end', { x: 170 + COLUMN_GAP, y }],
            ['note', { x: 0, y: y + MIN_SIZE.shutdown.h + ROW_GAP }],
        ]);
    });

    it('finds nothing to do on a board where every card has a place', () => {
        expect(spotsToPlace([flowNode('a', { spot: { x: 0, y: 0 } })]).size).toBe(0);
    });
});

describe('laying a pasted block out where it was aimed', () => {
    it('anchors the block at the aim, a row per chain along it', () => {
        const spots = pasteSpots([chained('a', 'b'), flowNode('b'), flowNode('c')], { x: 100, y: 200 });
        expect(spots.get('a')).toEqual({ x: 100, y: 200 });
        expect(spots.get('b')).toEqual({ x: 100 + CARD_WIDTH + COLUMN_GAP, y: 200 });
        expect(spots.get('c')).toEqual({ x: 100, y: 200 + NOMINAL_CARD_HEIGHT + ROW_GAP });
    });

    it('keeps the block on the canvas side of the origin', () => {
        expect(pasteSpots([flowNode('a')], { x: -30, y: -10 }).get('a')).toEqual({ x: 0, y: 0 });
    });
});

describe('the arrow between two cards', () => {
    const box = (x: number, y: number) => ({ x, y, w: 100, h: 50 });

    it('leaves the side of the card the other one is on', () => {
        expect(arrowEnds(box(0, 0), box(200, 0))).toEqual({ x1: 100, y1: 25, x2: 200, y2: 25 });
    });

    it('leaves the bottom of a card the chain runs downwards from', () => {
        const ends = arrowEnds(box(0, 0), box(0, 200));
        expect(ends).toEqual({ x1: 50, y1: 50, x2: 50, y2: 200 });
    });

    it('runs backwards as readily as forwards', () => {
        const ends = arrowEnds(box(200, 0), box(0, 0));
        expect(ends).toEqual({ x1: 200, y1: 25, x2: 100, y2: 25 });
    });

    it('stops short of the card it points at by the room its head needs', () => {
        expect(arrowEnds(box(0, 0), box(200, 0), 10)).toEqual({ x1: 100, y1: 25, x2: 190, y2: 25 });
    });

    it('is not drawn at all between two cards lying on one another', () => {
        expect(arrowEnds(box(0, 0), box(0, 0))).toBeNull();
    });

    it('never pulls its head back past where it started', () => {
        const ends = arrowEnds(box(0, 0), box(102, 0), 40);
        expect(ends?.x2).toBeGreaterThanOrEqual(ends?.x1 ?? 0);
    });

    it('leaves a card through the corner where the other one is diagonal to it', () => {
        expect(edgeOf({ x: 0, y: 0, w: 100, h: 100 }, 1000, 1000)).toEqual({ x: 100, y: 100 });
    });
});

describe('the shapes the nodes are drawn as', () => {
    it('draws work as cards and the rest as BPMN symbols', () => {
        expect([symbolKindOf('ai'), symbolKindOf('human')]).toEqual(['rect', 'rect']);
        expect([symbolKindOf('shutdown'), symbolKindOf('scheduler')]).toEqual(['event', 'event']);
        const diamondTypes = [PARALLEL_GATEWAY, 'exclusive-gateway', 'limiter'] as const;
        expect(diamondTypes.map(symbolKindOf)).toEqual(['diamond', 'diamond', 'diamond']);
    });

    it('draws a symbol narrower than a card', () => {
        expect(cardWidthOf('ai')).toBe(CARD_WIDTH);
        expect(cardWidthOf('scheduler')).toBe(SYMBOL_WIDTH);
        expect(cardWidthOf(PARALLEL_GATEWAY)).toBe(SYMBOL_WIDTH);
        expect(SYMBOL_WIDTH).toBeLessThan(CARD_WIDTH);
    });

    it('takes each shape to be its own height before it has been measured', () => {
        expect(nominalHeightOf('human')).toBe(NOMINAL_CARD_HEIGHT);
        expect(nominalHeightOf('shutdown')).toBe(NOMINAL_EVENT_HEIGHT);
        expect(nominalHeightOf(PARALLEL_GATEWAY)).toBe(NOMINAL_DIAMOND_HEIGHT);
    });

    it('uses the same minimum dimensions as the store geometry report', () => {
        expect(MIN_SIZE).toEqual(cardMinima);
    });

    it('keeps a resized card above its own kind\'s minimum', () => {
        expect(cardSizeOf('human', { w: 50, h: 10 })).toEqual({ w: MIN_SIZE.human.w, h: MIN_SIZE.human.h });
        expect(cardSizeOf('note', { w: 50, h: 10 })).toEqual({ w: MIN_SIZE.note.w, h: MIN_SIZE.note.h });
        expect(cardSizeOf(PARALLEL_GATEWAY, { w: 20, h: 20 })).toEqual(MIN_SIZE[PARALLEL_GATEWAY]);
    });

    it('keeps a symbol at least as wide as its shape, and wider when somebody drags it', () => {
        expect(MIN_SIZE[PARALLEL_GATEWAY].w).toBeGreaterThan(SYMBOL_WIDTH / 2);
        expect(cardSizeOf(PARALLEL_GATEWAY, { w: 300 })).toEqual({ w: 300, h: null });
    });

    it('falls back to the kind\'s default width without a stored size', () => {
        expect(cardSizeOf('human', null)).toEqual({ w: CARD_WIDTH, h: null });
        expect(cardSizeOf('scheduler', undefined)).toEqual({ w: SYMBOL_WIDTH, h: null });
        expect(cardSizeOf('note', { w: 140, h: 0 })).toEqual({ w: 140, h: null });
    });
});

describe('the arrow between two symbols', () => {
    const eventAt = (x: number) => ({ x, y: 8, w: SYMBOL_WIDTH, h: NOMINAL_EVENT_HEIGHT });

    /** An arrow's ends within a hair: the ray crossings are quotients, never exact. */
    const expectEnds = (
        ends: { x1: number; y1: number; x2: number; y2: number } | null,
        x1: number, y1: number, x2: number, y2: number,
    ) => {
        expect(ends?.x1).toBeCloseTo(x1, 5);
        expect(ends?.y1).toBeCloseTo(y1, 5);
        expect(ends?.x2).toBeCloseTo(x2, 5);
        expect(ends?.y2).toBeCloseTo(y2, 5);
    };

    it('aims at the shape’s middle rather than the label’s', () => {
        expect(shapeAnchor(eventAt(8), 'event')).toEqual({ x: 88, y: 39 });
        expect(shapeAnchor({ x: 8, y: 8, w: SYMBOL_WIDTH, h: NOMINAL_DIAMOND_HEIGHT }, 'diamond')).toEqual({ x: 88, y: 48 });
        expect(shapeAnchor({ x: 0, y: 0, w: 100, h: 50 }, 'rect')).toEqual({ x: 50, y: 25 });
    });

    it('leaves an event’s circle where the ray crosses it', () => {
        expect(edgeOfEllipse(0, 0, 10, 10, 100, 0)).toEqual({ x: 10, y: 0 });
        expect(edgeOfEllipse(0, 0, 10, 10, 0, 50)).toEqual({ x: 0, y: 10 });
        const at = edgeOfEllipse(0, 0, 10, 10, 100, 100);
        expect(at.x).toBeCloseTo(7.07, 2);
        expect(at.y).toBeCloseTo(7.07, 2);
    });

    it('leaves a diamond where the ray crosses it', () => {
        expect(edgeOfDiamond(0, 0, 10, 10, 100, 0)).toEqual({ x: 10, y: 0 });
        expect(edgeOfDiamond(0, 0, 10, 10, 0, 50)).toEqual({ x: 0, y: 10 });
        expect(edgeOfDiamond(0, 0, 10, 10, 100, 100)).toEqual({ x: 5, y: 5 });
    });

    it('runs shape to shape between two events side by side', () => {
        expectEnds(arrowEndsBetween(eventAt(8), 'event', eventAt(300), 'event', 3), 116, 39, 349, 39);
    });

    it('runs point to point between two diamonds side by side', () => {
        const box = (x: number) => ({ x, y: 8, w: SYMBOL_WIDTH, h: NOMINAL_DIAMOND_HEIGHT });
        expectEnds(arrowEndsBetween(box(8), 'diamond', box(300), 'diamond', 3), 124, 48, 341, 48);
    });

    it('leaves a card’s edge aimed at a symbol’s shape middle', () => {
        expectEnds(arrowEndsBetween(
            { x: 0, y: 0, w: 100, h: 50 }, 'rect',
            { x: 300, y: -6, w: SYMBOL_WIDTH, h: NOMINAL_EVENT_HEIGHT }, 'event', 3,
        ), 100, 25, 349, 25);
    });

    it('is not drawn at all where the two anchors coincide', () => {
        expect(arrowEndsBetween(eventAt(8), 'event', eventAt(8), 'event')).toBeNull();
    });
});

describe('how big the canvas has to be', () => {
    it('reaches past the furthest edge of the furthest card', () => {
        const size = canvasSize([
            { x: 0, y: 0, w: CARD_WIDTH, h: NOMINAL_CARD_HEIGHT },
            { x: 500, y: 300, w: CARD_WIDTH, h: NOMINAL_CARD_HEIGHT },
        ]);
        expect(size.width).toBeGreaterThan(500 + CARD_WIDTH);
        expect(size.height).toBeGreaterThan(300 + NOMINAL_CARD_HEIGHT);
    });
});

describe('the cards a box picks out', () => {
    const boxes = new Map([
        ['left', { x: 0, y: 0, w: 100, h: 100 }],
        ['right', { x: 200, y: 0, w: 100, h: 100 }],
        ['below', { x: 0, y: 200, w: 100, h: 100 }],
    ]);

    it('takes every card it overlaps, in board order', () => {
        expect(boxesInRect(boxes, { x: 0, y: 0, w: 500, h: 500 })).toEqual(['left', 'right', 'below']);
    });

    it('takes a card it only partly covers', () => {
        expect(boxesInRect(boxes, { x: 50, y: 50, w: 60, h: 60 })).toEqual(['left']);
    });

    it('takes no card where it covers none', () => {
        expect(boxesInRect(boxes, { x: 120, y: 120, w: 60, h: 60 })).toEqual([]);
    });

    it('leaves a card it merely touches at an edge', () => {
        expect(boxesInRect(boxes, { x: 100, y: 0, w: 100, h: 100 })).toEqual([]);
    });
});
