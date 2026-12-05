import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WorkerClient } from 'kiao-worker';
import { parseTempMd } from '@kiao-dashboard-kit/template-lang';
import {
    AI_TEMPLATE_PATH, ensureDefaultFlowNodeTemplates, HUMAN_TEMPLATE_PATH, listFlowNodeTemplates,
    FLOW_NODE_TEMPLATES_PATH, flowNodeBodyTemplate, parseDescriptionTemplate, templateForType, templateName,
} from './flowNodeTemplates';

/** The folder a flow node's description is written from. */

const client = {
    listFiles: vi.fn(),
    createFolder: vi.fn(),
    update: vi.fn(),
};

const asClient = () => client as unknown as WorkerClient;

const file = (path: string, isDirectory = false) => ({ path, isDirectory });

beforeEach(() => {
    vi.clearAllMocks();
    client.listFiles.mockResolvedValue([]);
    client.createFolder.mockResolvedValue(undefined);
    client.update.mockResolvedValue(undefined);
});

describe('the flow node templates on offer', () => {
    it('is the folder’s `.temp.md` files, by the name it shows them under', async () => {
        client.listFiles.mockResolvedValue([
            file(`${FLOW_NODE_TEMPLATES_PATH}/Refactoring.temp.md`),
            file(`${FLOW_NODE_TEMPLATES_PATH}/Bug report.temp.md`),
            file(`${FLOW_NODE_TEMPLATES_PATH}/notes.md`),
            file(`${FLOW_NODE_TEMPLATES_PATH}/drafts`, true),
        ]);

        const found = await listFlowNodeTemplates(asClient());

        expect(client.listFiles).toHaveBeenCalledWith(FLOW_NODE_TEMPLATES_PATH);
        expect(found.map(templateName)).toEqual(['Bug report', 'Refactoring']);
    });

    it('is nothing at all where the folder is not there', async () => {
        client.listFiles.mockRejectedValue(new Error('404'));

        expect(await listFlowNodeTemplates(asClient())).toEqual([]);
    });
});

describe('the two templates a node’s type names', () => {
    it('is AI for a node Claude plays and Human for one somebody does', () => {
        expect(templateForType('ai')).toBe(AI_TEMPLATE_PATH);
        expect(templateForType('human')).toBe(HUMAN_TEMPLATE_PATH);
        expect(templateForType('shutdown')).toBeNull();
        expect(templateForType('scheduler')).toBeNull();
    });

    it('writes the bundled templates when both are missing', async () => {
        const found = await ensureDefaultFlowNodeTemplates(asClient());

        expect(client.createFolder).toHaveBeenCalledWith(FLOW_NODE_TEMPLATES_PATH);
        expect(found).toEqual([AI_TEMPLATE_PATH, HUMAN_TEMPLATE_PATH]);

        const written = Object.fromEntries(client.update.mock.calls);
        for (const path of [AI_TEMPLATE_PATH, HUMAN_TEMPLATE_PATH]) {
            const bundled = readFileSync(resolve(import.meta.dirname, '../../../../..', path), 'utf8')
                .replaceAll('\r\n', '\n');
            expect(written[path]).toBe(bundled);
        }
    });

    it('writes AI’s commit instruction as an optional section after the description', async () => {
        await ensureDefaultFlowNodeTemplates(asClient());

        const written = Object.fromEntries(client.update.mock.calls);
        const ai = parseTempMd(written[AI_TEMPLATE_PATH]);

        expect(ai.subTemplates.map(({ id, defaultText }) => ({ id, defaultText })))
            .toEqual([{ id: 'commit', defaultText: '' }]);
        expect(ai.rootTemplate.textTemplate).toBe('${flowNodeDescription}\n\n${commit}');
        expect(parseTempMd(written[HUMAN_TEMPLATE_PATH]).subTemplates).toEqual([]);
    });

    it('leaves the one the store already has, and writes only the other', async () => {
        client.listFiles.mockResolvedValue([file(AI_TEMPLATE_PATH), file(`${FLOW_NODE_TEMPLATES_PATH}/Bug report.temp.md`)]);

        const found = await ensureDefaultFlowNodeTemplates(asClient());

        expect(client.update).toHaveBeenCalledTimes(1);
        expect(client.update.mock.calls[0][0]).toBe(HUMAN_TEMPLATE_PATH);
        expect(found.map(templateName)).toEqual(['AI', 'Bug report', 'Human']);
    });

    it('writes nothing where both are there', async () => {
        client.listFiles.mockResolvedValue([file(AI_TEMPLATE_PATH), file(HUMAN_TEMPLATE_PATH)]);

        expect(await ensureDefaultFlowNodeTemplates(asClient())).toEqual([AI_TEMPLATE_PATH, HUMAN_TEMPLATE_PATH]);
        expect(client.createFolder).not.toHaveBeenCalled();
        expect(client.update).not.toHaveBeenCalled();
    });

    // A store that cannot be written to still offers what it really holds: the select is drawn on what came.
    it('offers what listing found when the store refuses the write', async () => {
        client.listFiles.mockResolvedValue([file(`${FLOW_NODE_TEMPLATES_PATH}/Bug report.temp.md`)]);
        client.update.mockRejectedValue(new Error('read-only'));

        const found = await ensureDefaultFlowNodeTemplates(asClient());

        expect(found.map(templateName)).toEqual(['Bug report']);
    });
});

describe('a multi-part task description', () => {
    /** Markdown, a line at a time — a template literal cannot hold the fences a .temp.md is made of. */
    const md = (...lines: string[]): string => lines.join('\n');

    it('is a complete .temp.md template, optional blocks included', () => {
        const template = parseDescriptionTemplate(md(
            '# Review',
            '',
            '## Root',
            '',
            '### textTemplate',
            '',
            '```text',
            'Read ${what:text}.${context}',
            '```',
            '',
            '## Context',
            '',
            '### defaultText',
            '',
            '```text',
            '',
            '```',
            '',
            '### textTemplate',
            '',
            '```text',
            ' Context: ${detail:text}.',
            '```',
        ));

        expect(template.name).toBe('Review');
        expect(template.rootTemplate.textTemplate).toBe('Read ${what:text}.${context}');
        expect(template.subTemplates).toEqual([
            { id: 'context', textTemplate: ' Context: ${detail:text}.', defaultText: '' },
        ]);
    });

    it('reads plain words as the Root alone, rather than dropping them', () => {
        const template = parseDescriptionTemplate('Read ${what:text}.');

        expect(template).not.toHaveProperty('name');
        expect(template.rootTemplate.textTemplate).toBe('Read ${what:text}.');
        expect(template.subTemplates).toEqual([]);
    });
});

it('reads a task template without its legacy title or index', () => {
    const body = '# Review\n\nNotes for the old template.\n\n## Root\n\n### textTemplate\n\nReview ${artifact:text}.';

    expect(flowNodeBodyTemplate(body, true)).toEqual({
        rootTemplate: { id: 'root', textTemplate: 'Review ${artifact:text}.' },
        subTemplates: [],
    });
    expect(flowNodeBodyTemplate(body, false).rootTemplate.textTemplate).toBe(body);
});
