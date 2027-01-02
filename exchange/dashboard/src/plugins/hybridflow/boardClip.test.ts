import { describe, it, expect } from 'vitest';
import { flowNodeClipText, flowNodesClipText, KnownAgents, KnownRunners, preparePastedFlowNodes, readBoardClip } from './boardClip';
import { newFlowNode, FlowNode } from './boardContent';

const readFlowNodesClip = (text: string, agents?: KnownAgents, runners?: KnownRunners) => {
    const clip = readBoardClip(text);
    return clip?.kind === 'nodes' ? preparePastedFlowNodes(clip.flowNodes, agents, runners) : [];
};

const FLOW_NODE = newFlowNode('Write the plan', 'Introduction.', { model: 'opus', effort: 'high' });

/** The one flow node a text holds, which is what most of these are about, or null where it holds. */
const oneFlowNode = (text: string): FlowNode | null => {
    const flowNodes = readFlowNodesClip(text);
    return flowNodes.length === 1 ? flowNodes[0] : null;
};

describe('copying', () => {
    it('writes a flow node that says what it is', () => {
        const parsed = JSON.parse(flowNodeClipText(FLOW_NODE));
        expect(parsed.kind).toBe('kiao-flow-node');
        expect(parsed.flowNode).toMatchObject({
            title: 'Write the plan',
            body: 'Introduction.',
            settings: { model: 'opus', effort: 'high' },
        });
    });

});

describe('pasting', () => {
    it('remaps copied start events and keeps external calls', () => {
        const start = { ...newFlowNode('Entry'), type: 'start' as const };
        const caller = { ...newFlowNode('Call', 'payload'), type: 'call' as const,
            call: { startId: start.id, value: 'description' as const, wait: true } };
        const [copy, target] = readFlowNodesClip(flowNodesClipText([caller, start]));
        expect(copy.call).toEqual({ ...caller.call, startId: target.id });
        expect(oneFlowNode(flowNodeClipText(caller))).toMatchObject({ body: 'payload', call: caller.call });
    });

    it('remaps both directions and drops references outside the selection', () => {
        const schema = { ...newFlowNode('Schema'), type: 'value' as const, valueType: 'json-schema' };
        const [copy, task, wait, script] = readFlowNodesClip(flowNodesClipText([
            schema,
            { ...newFlowNode('Check'), inputType: 'external', outputType: schema.id },
            { ...newFlowNode('Wait'), type: 'scheduler', inputType: schema.id },
            { ...newFlowNode('Notify'), type: 'system-script', inputType: schema.id, outputType: 'external' },
        ]));
        expect(copy.id).not.toBe(schema.id);
        expect(task).toMatchObject({ inputType: '', outputType: copy.id });
        expect(wait).toMatchObject({ inputType: copy.id, outputType: copy.id });
        expect(script).toMatchObject({ inputType: copy.id, outputType: '' });
    });

    // The copy is of what a flow node is, never of which flow node it is: a clipboard pastes twice.
    it('gives a pasted flow node an id of its own', () => {
        const pasted = oneFlowNode(flowNodeClipText(FLOW_NODE))!;
        expect(pasted.id).not.toBe(FLOW_NODE.id);
        expect(pasted).toMatchObject({ title: 'Write the plan', body: 'Introduction.' });
    });

    it('preserves the activation flag when copying a Kiao Ready event', () => {
        const copy = oneFlowNode(flowNodeClipText({ ...newFlowNode('Boot'), type: 'kiao-ready', enabled: true }));
        expect(copy).toMatchObject({ type: 'kiao-ready', enabled: true });
    });

    it('keeps a startup runner or disables the copy when that runner is missing', () => {
        const clip = flowNodeClipText({ ...newFlowNode('Boot'), type: 'kiao-ready', enabled: true, settings: { runner: 'lab' } });
        expect(readFlowNodesClip(clip, undefined, new Set(['lab']))[0]).toMatchObject({ enabled: true, settings: { runner: 'lab' } });
        const [missing] = readFlowNodesClip(clip);
        expect(missing.settings.runner).toBeUndefined();
        expect(missing.enabled).toBeFalsy();
    });

    it('copies the recurring rule without activating the pasted scheduler', () => {
        const copy = oneFlowNode(flowNodeClipText({
            ...newFlowNode('Remind'), type: 'scheduler', at: 'weekly Tue 09:15', scheduleActive: true,
        }))!;
        expect(copy.at).toBe('weekly Tue 09:15');
        expect(copy.scheduleActive).toBeUndefined();
    });

    it('preserves the interpreter, source and execution environment of a copied script', () => {
        const fields = {
            type: 'system-script' as const, scriptType: 'python' as const, script: 'print(42)',
            workingFolder: '/reports', containerProfile: 'reports', environment: { SCOPE: '{{board.project}}' },
        };
        expect(oneFlowNode(flowNodeClipText({ ...newFlowNode('Run'), ...fields }))).toMatchObject(fields);
        expect(oneFlowNode('{"title":"Legacy","type":"system-script","script":"echo ok"}'))
            .toMatchObject({ scriptType: 'system', script: 'echo ok' });
    });

    it('never treats an unknown script interpreter as the shell', () => {
        expect(() => oneFlowNode('{"title":"Bad","type":"system-script","scriptType":"other"}'))
            .toThrow('Unsupported script type');
    });

    it('keeps role fields on the clipboard', () => {
        const original = {
            ...newFlowNode('Reviewers'), type: 'role' as const, roleId: 'reviewers', roleKind: 'agent' as const,
            people: ['Alex Rivera', 'Sam Lee'], description: 'Review each release.',
        };
        const pasted = oneFlowNode(flowNodeClipText(original))!;
        expect(pasted.id).not.toBe(original.id);
        expect(pasted).toMatchObject({
            type: 'role', title: original.title, roleId: original.roleId, roleKind: original.roleKind,
            people: original.people, description: original.description,
        });
    });

    it('takes a bare flow node object', () => {
        expect(oneFlowNode('{"title":"Hand written","body":"b"}'))
            .toMatchObject({ title: 'Hand written', body: 'b' });
    });

    it('reads nothing out of a column an old copy wrote', () => {
        expect(readFlowNodesClip('{"title":"Ideas","flowNodes":[{"title":"One"}]}')).toEqual([]);
        expect(readFlowNodesClip(JSON.stringify({
            kind: 'kiao-workflow-column',
            version: 1,
            column: { title: 'Ideas', flowNodes: [{ title: 'One' }] },
        }))).toEqual([]);
    });

    it('reads nothing out of anything else', () => {
        expect(readFlowNodesClip('the shopping list')).toEqual([]);
        expect(readFlowNodesClip('[1, 2, 3]')).toEqual([]);
        expect(readFlowNodesClip('{"kind":"something-else","flowNode":{"title":"x"}}')).toEqual([]);
    });
});


describe('several flow nodes on the clipboard', () => {
    const FIRST = newFlowNode('First');
    const SECOND = newFlowNode('Second');

    it('writes them under one wrapper that says what they are', () => {
        const parsed = JSON.parse(flowNodesClipText([FIRST, SECOND]));
        expect(parsed.kind).toBe('kiao-flow-nodes');
        expect(parsed.flowNodes.map((flowNode: { title: string }) => flowNode.title)).toEqual(['First', 'Second']);
    });

    it('writes one node as a single node was always written', () => {
        expect(flowNodesClipText([FIRST])).toBe(flowNodeClipText(FIRST));
    });

    it('comes back in the order it was copied, each with an id of its own', () => {
        const pasted = readFlowNodesClip(flowNodesClipText([FIRST, SECOND]));
        expect(pasted.map(flowNode => flowNode.title)).toEqual(['First', 'Second']);
        expect(pasted.map(flowNode => flowNode.id)).not.toContain(FIRST.id);
        expect(new Set(pasted.map(flowNode => flowNode.id)).size).toBe(2);
    });

    it('takes a bare list of flow node objects, as a turn asked for them would write it', () => {
        expect(readFlowNodesClip('[{"title":"One"},{"title":"Two"}]').map(flowNode => flowNode.title))
            .toEqual(['One', 'Two']);
    });
});


describe('a chain on the clipboard', () => {
    const FIRST = newFlowNode('First', '', { model: 'opus' });
    const SECOND = newFlowNode('Second');

    it('goes with a flow node pasted on its own, which named one that is not in the clipboard', () => {
        const alone = {
            ...FIRST, onSuccess: { flowNode: SECOND.id, flowNodes: [], mode: 'continue' as const, compact: true },
        };
        expect(oneFlowNode(flowNodeClipText(alone))!.onSuccess)
            .toEqual({ flowNode: '', flowNodes: [], mode: 'continue', compact: true });
    });

    it('is rewritten where both its ends were copied together', () => {
        const linked = {
            ...FIRST, onSuccess: { flowNode: SECOND.id, flowNodes: [], mode: 'continue' as const, compact: true },
        };
        const pasted = readFlowNodesClip(flowNodesClipText([linked, SECOND]));
        expect(pasted[0].onSuccess).toEqual({ flowNode: pasted[1].id, flowNodes: [], mode: 'continue', compact: true });
    });

    it('goes where only the node that starts it was picked out', () => {
        const linked = {
            ...FIRST, onSuccess: { flowNode: SECOND.id, flowNodes: [], mode: 'continue' as const, compact: true },
        };
        const pasted = readFlowNodesClip(flowNodesClipText([linked, newFlowNode('Unrelated')]));
        expect(pasted[0].onSuccess).toEqual({ flowNode: '', flowNodes: [], mode: 'continue', compact: true });
    });
});


describe('the type of a flow node on the clipboard', () => {
    it('travels, and brings a Scheduler’s datetime with it', () => {
        const waits = { ...newFlowNode('Overnight'), type: 'scheduler' as const, at: '2026-09-03T22:00' };
        const pasted = oneFlowNode(flowNodeClipText(waits))!;
        expect(pasted.type).toBe('scheduler');
        expect(pasted.at).toBe('2026-09-03T22:00');
    });

    it('keeps timer references and drops retired nodes and their links', () => {
        const pasted = readFlowNodesClip(JSON.stringify([
            { id: 'timer', title: 'Wait', type: 'scheduler', duration: '{{input.minutes}}m', onSuccess: { flowNode: 'watch' } },
            { id: 'watch', title: 'Watch', type: 'bitbucket-commit-status', commitId: 'team/repo@a1b2c3d' },
        ]));
        expect(pasted).toHaveLength(1);
        expect(pasted[0].duration).toBe('{{input.minutes}}m');
        expect(pasted[0].onSuccess.flowNode).toBe('');
    });

    it('keeps a limiter from taking its last branch when its first branch was retired', () => {
        const [limiter, finish] = readFlowNodesClip(JSON.stringify([
            { id: 'limit', type: 'limiter', onSuccess: { flowNodes: ['watch', 'finish'] }, branchLabels: { finish: 'Exhausted' } },
            { id: 'watch', type: 'bitbucket-pr-status' },
            { id: 'finish', type: 'shutdown' },
        ]));
        expect(finish.type).toBe('shutdown');
        expect(limiter.onSuccess.flowNodes).toEqual([]);
        expect(limiter.branchLabels).toBeUndefined();
    });

    it('is read off the settings where the clipboard says none', () => {
        const older = JSON.stringify({ id: 'x', title: 'Ship it', settings: { model: 'opus' } });
        expect(oneFlowNode(older)!.type).toBe('ai');
        expect(oneFlowNode(JSON.stringify({ id: 'x', title: 'Ship it' }))!.type).toBe('human');
    });
});


describe('a tagged flow node on the clipboard', () => {
    it('carries its words into whatever store it is pasted in', () => {
        const filed = { ...newFlowNode('Filed'), tags: ['bug', 'ui'] };
        expect(oneFlowNode(flowNodeClipText(filed))!.tags).toEqual(['bug', 'ui']);
    });

    it('reads the words of a bare flow node somebody wrote by hand', () => {
        const pasted = oneFlowNode('{ "title": "Asked for", "tags": ["bug", " bug ", 7] }')!;
        expect(pasted.tags).toEqual(['bug']);
    });
});

describe('a played flow node on the clipboard', () => {
    it('keeps where it stands and leaves its chat behind', () => {
        const played = { ...newFlowNode('Played', 'Asked.\n\n---\n\nAnswered.'), status: 'done' as const, chat: 'chat-1' };
        const pasted = oneFlowNode(flowNodeClipText(played))!;
        expect(pasted.status).toBe('done');
        // The id names a conversation of this instance, and two nodes on one chat because one was copied from.
        expect(pasted.chat).toBe('');
    });
});

describe('a managed agent on the clipboard', () => {
    const AGENT = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const played = () =>
        newFlowNode('Played', 'Do it.', { agent: AGENT, effort: 'high', folder: '/' });

    it('keeps a managed agent this store keeps', () => {
        const pasted = readFlowNodesClip(flowNodeClipText(played()), new Set([AGENT]))[0];
        expect(pasted.settings).toEqual({ agent: AGENT, effort: 'high', folder: '/' });
    });

    it('leaves behind an agent this store does not keep', () => {
        const elsewhere = readFlowNodesClip(flowNodeClipText(played()), new Set(['another-store-agent']))[0];
        expect(elsewhere.settings).toEqual({ effort: 'high', folder: '/' });
        expect(oneFlowNode(flowNodeClipText(played()))!.settings).toEqual({ effort: 'high', folder: '/' });
    });

    it('keeps the harness of a node written before managed agents', () => {
        const played = newFlowNode('Played', 'Do it.', { agent: 'claude', model: 'opus', effort: 'high' });
        const pasted = oneFlowNode(flowNodeClipText(played))!;
        expect(pasted.settings).toEqual({ agent: 'claude', model: 'opus', effort: 'high' });
    });
});

describe('a runner pin on the clipboard', () => {
    const AGENT = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
    const RUNNER = 'c9f5e2a1-7b3d-4e6a-9e1c-2d4b6a8c0e12';
    const played = () =>
        newFlowNode('Played', 'Do it.', { agent: AGENT, effort: 'high', folder: '/', runner: RUNNER });

    it('keeps a pin to a runner this store keeps', () => {
        const pasted = readFlowNodesClip(flowNodeClipText(played()), new Set([AGENT]), new Set([RUNNER]))[0];
        expect(pasted.settings).toEqual({ agent: AGENT, effort: 'high', folder: '/', runner: RUNNER });
    });

    it('leaves behind a pin to a runner this store does not keep', () => {
        const elsewhere = readFlowNodesClip(flowNodeClipText(played()),
            new Set([AGENT]), new Set(['another-store-runner']))[0];
        expect(elsewhere.settings).toEqual({ agent: AGENT, effort: 'high', folder: '/' });
        expect(oneFlowNode(flowNodeClipText(played()))!.settings).toEqual({ effort: 'high', folder: '/' });
    });
});

describe('a pasted flow node and what it claims happens after it', () => {
    it('settles what a Human flow node said about the chat and leaves an AI one alone', () => {
        const human = oneFlowNode(JSON.stringify({
            id: 'x', title: 'By hand', onSuccess: { flowNode: 'elsewhere', flowNodes: [], mode: 'continue', compact: true },
        }))!;
        expect(human.onSuccess.mode).toBe('end');
        expect(human.onSuccess.compact).toBe(false);

        const ai = oneFlowNode(JSON.stringify({
            id: 'y', title: 'Claude’s', settings: { model: 'opus' },
            onSuccess: { flowNode: 'elsewhere', flowNodes: [], mode: 'continue', compact: true },
        }))!;
        expect(ai.onSuccess.mode).toBe('continue');
        expect(ai.onSuccess.compact).toBe(true);
    });
});

/** Where a node sat on the board canvas of the board it came from. */
describe('a placed flow node on the clipboard', () => {
    it('arrives unplaced, whatever the clipboard said', () => {
        const [pasted] = readFlowNodesClip(JSON.stringify({
            kind: 'kiao-flow-node',
            version: 1,
            flowNode: { id: 't', title: 'Placed', spot: { x: 320, y: 160 } },
        }));
        expect(pasted.spot).toBeNull();
    });
});


describe('a copy written before the rename', () => {
    it('pastes one node wrapped the old way', () => {
        const [pasted] = readFlowNodesClip(JSON.stringify({
            kind: 'kiao-workflow-flow-node',
            version: 1,
            flowNode: { id: 't', title: 'Old copy' },
        }));
        expect(pasted.title).toBe('Old copy');
    });

    it('pastes several nodes wrapped the old way', () => {
        const pasted = readFlowNodesClip(JSON.stringify({
            kind: 'kiao-workflow-flow-nodes',
            version: 1,
            flowNodes: [{ id: 'a', title: 'One' }, { id: 'b', title: 'Two' }],
        }));
        expect(pasted.map(flowNode => flowNode.title)).toEqual(['One', 'Two']);
    });
});

describe('gateway branches and exclusive routes on the clipboard', () => {
    const JOIN = { ...newFlowNode('Join'), type: 'gateway' as const };
    const LEFT = newFlowNode('Left');
    const RIGHT = newFlowNode('Right');

    it('preserves the parallel gateway type and rewrites branches copied together', () => {
        const join = {
            ...JOIN, onSuccess: { flowNode: '', flowNodes: [LEFT.id, RIGHT.id], mode: 'end' as const, compact: false },
        };
        const pasted = readFlowNodesClip(flowNodesClipText([join, LEFT, RIGHT]));
        expect(pasted[0].type).toBe('gateway');
        expect(pasted[0].onSuccess.flowNodes).toEqual([pasted[1].id, pasted[2].id]);
    });

    it('leaves behind the branches that were not copied with it', () => {
        const join = {
            ...JOIN, onSuccess: { flowNode: '', flowNodes: [LEFT.id, RIGHT.id], mode: 'end' as const, compact: false },
        };
        const pasted = readFlowNodesClip(flowNodesClipText([join, LEFT]));
        expect(pasted[0].onSuccess.flowNodes).toEqual([pasted[1].id]);
    });

    it('remaps exclusive routes in order and drops routes to uncopied nodes', () => {
        const decision = {
            ...JOIN, type: 'exclusive-gateway' as const,
            onSuccess: { ...JOIN.onSuccess, flowNodes: [LEFT.id, RIGHT.id] },
            branchLabels: { [LEFT.id]: 'yes', [RIGHT.id]: 'no' },
            routes: [
                { condition: 'input.first', flowNode: LEFT.id },
                { condition: 'input.second', flowNode: RIGHT.id },
                { condition: 'true', flowNode: LEFT.id },
            ],
        };
        const [pasted, left] = readFlowNodesClip(flowNodesClipText([decision, LEFT]));
        expect(pasted.branchLabels).toEqual({ [left.id]: 'yes' });
        expect(pasted.routes).toEqual([
            { condition: 'input.first', flowNode: left.id },
            { condition: 'true', flowNode: left.id },
        ]);
    });
});
