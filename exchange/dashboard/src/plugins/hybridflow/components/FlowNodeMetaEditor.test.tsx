import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from 'src/test/render';

// Each harness offers a different set of models and reasoning levels.
const TEST_HARNESSES = await vi.hoisted(async () => {
    const { harnessOptions } = await import('src/test/harnesses');
    return [
        harnessOptions({
            models: [{ value: 'opus', label: 'Opus' }, { value: 'haiku', label: 'Haiku' }],
            activeModels: ['opus', 'haiku'],
            efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
            permissionModes: [...harnessOptions().permissionModes, { value: 'auto', label: 'Auto' }],
        }),
        harnessOptions({
            value: 'codex', label: 'Codex',
            models: [{ value: 'gpt-5.1-codex', label: 'gpt-5.1-codex' }],
            activeModels: ['gpt-5.1-codex'],
            efforts: [{ value: 'medium', label: 'Medium' }],
            permissionModes: [{ value: 'bypassPermissions', label: 'Bypass permissions' }, { value: 'auto', label: 'Auto' }],
        }),
        harnessOptions({
            value: 'vibe', label: 'Mistral Vibe',
            models: [{ value: 'mistral-large-4-0', label: 'Mistral Large 4',
                efforts: [{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }] }],
            activeModels: ['mistral-large-4-0'],
            efforts: [{ value: 'max', label: 'Max' }],
        }),
        harnessOptions({
            value: 'pi', label: 'Pi (Harness)',
            models: [],
            efforts: [],
            defaultProfileId: 'pi-main',
            profiles: [{
                id: 'pi-main', name: 'Pi', revision: 1, installationId: 'pi-1.7.0',
                connections: [], defaultModel: 'DeepSeek/deepseek-flash', defaultEffort: 'medium',
                status: 'ready', secretStates: {},
                models: [{
                    value: 'DeepSeek/deepseek-flash', label: 'deepseek-flash · DeepSeek',
                    provider: 'DeepSeek', modelId: 'deepseek-flash',
                    efforts: [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }],
                    capabilities: {},
                }],
            }],
        }),
    ];
});

const TEST_MANAGED = vi.hoisted(() => [
    {
        id: 'agent-1', name: 'Reviewer', harnesses: ['claude'],
        createdAt: '', updatedAt: '', revision: 1,
    },
    {
        id: 'agent-2', name: 'Runner', harnesses: ['codex'],
        createdAt: '', updatedAt: '', revision: 1,
    },
    {
        id: 'agent-3', name: 'Writer', harnesses: ['claude'],
        createdAt: '', updatedAt: '', revision: 1,
    },
    {
        id: 'agent-4', name: 'Flasher', harnesses: ['pi'],
        createdAt: '', updatedAt: '', revision: 1,
    },
].map(agent => ({ ...agent, published: { ...agent, agentId: agent.id, version: '1.0.0', publishedAt: '' } })));

vi.mock('../useHarnessOptions', () => ({
    useHarnessOptions: () => ({
        harnesses: TEST_HARNESSES,
        optionsFor: (harness: string) => TEST_HARNESSES.find(one => one.value === harness) ?? TEST_HARNESSES[0],
    }),
}));

vi.mock('../Agents-ctx', () => ({
    useAgents: () => ({ agents: TEST_MANAGED, loading: false, error: null }),
}));

import { writeDraggedFiles } from '@kiao-dashboard-core';
import { FlowNodeMetaEditor } from './FlowNodeMetaEditor';
import type { FlowNodeSettings } from '../flowNodeSettings';
import type { FlowNodeType } from '../flowNodeType';

const onChange = vi.fn();
const onSchedule = vi.fn();

/** The type is a field, but a node holding an agent is an AI node: that is how a board is read. */
const show = (settings: FlowNodeSettings, type?: FlowNodeType, at = '') => render(
    <FlowNodeMetaEditor
        type={type ?? (settings.agent || settings.model ? 'ai' : 'human')}
        settings={settings}
        at={at}
        onChange={onChange}
        onSchedule={onSchedule}
    />,
);

/** One of the selects. */
const selectBox = (label: string) =>
    label === 'Agent' ? screen.getByRole('button', { name: label })
        : screen.getByRole('combobox', { name: label }).closest<HTMLElement>('.ant-select')!;

const effortChoices = () => {
    fireEvent.mouseDown(selectBox('Effort').querySelector('.ant-select-content')!);
    return Array.from(document.querySelectorAll('.ant-select-item-option-content'), option => option.textContent);
};

/** Opens a select and takes the choice named. */
const choose = (label: string, option: string) => {
    if (label === 'Agent') {
        fireEvent.click(selectBox(label));
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${option} · `) }));
        return;
    }
    fireEvent.mouseDown(selectBox(label).querySelector('.ant-select-content')!);
    fireEvent.click(screen.getByText(option, { selector: '.ant-select-item-option-content' }));
};

beforeEach(() => {
    vi.clearAllMocks();
});

describe('FlowNodeMetaEditor', () => {
    it('offers no type selector', () => {
        show({ agent: 'agent-1' });
        expect(screen.queryByRole('combobox', { name: 'Flow node type' })).toBeNull();
    });

    it('asks a flow node that says nothing nothing about a turn', () => {
        show({});
        expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Effort' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Permission mode' })).toBeNull();
        expect(screen.getByLabelText('Task folder')).toHaveValue('');
    });

    it('asks a flow node naming an agent what plays it', () => {
        show({ agent: 'agent-1' });
        expect(selectBox('Agent')).toHaveTextContent('Reviewer');
        expect(selectBox('Effort')).toBeTruthy();
        expect(selectBox('Permission mode')).toBeTruthy();
    });

    it('shows a flow node naming a harness and a model as AI', () => {
        show({ agent: 'claude', model: 'opus' });
        expect(selectBox('Agent')).toHaveTextContent('claude / opus');
    });

    it('leaves the effort empty for a flow node that names none', () => {
        show({ agent: 'agent-1' });
        expect(selectBox('Effort').querySelector('.ant-select-placeholder')).toHaveTextContent('Effort');
        expect(selectBox('Effort').querySelector('.ant-select-content-value')).toBeNull();
    });

    it('requires an explicit choice when a saved Vibe effort is unavailable for this model', () => {
        show({ agent: 'vibe', model: 'mistral-large-4-0', effort: 'max' });
        const effort = screen.getByRole('combobox', { name: 'Effort' });
        expect(effort).toHaveAttribute('aria-invalid', 'true');
        expect(effort).toHaveAccessibleDescription(/does not support “max”/);
        expect(selectBox('Effort').querySelector('.ant-select-placeholder')).toHaveTextContent('Effort');
        expect(onChange).not.toHaveBeenCalled();
        expect(effortChoices()).toEqual(['Medium', 'High']);
        fireEvent.click(screen.getByText('Medium', { selector: '.ant-select-item-option-content' }));
        expect(onChange).toHaveBeenCalledWith({ effort: 'medium' });
    });

    it('marks an agent still waiting on an effort, a mode or a folder', () => {
        show({ agent: 'agent-1' });
        expect(selectBox('Effort').className).toContain('ant-select-status-warning');
        expect(selectBox('Permission mode').className).toContain('ant-select-status-warning');
        expect(screen.getByLabelText('Task folder').closest('.ant-input-outlined')!.className)
            .toContain('ant-input-status-warning');
    });

    it('marks the folder alone once the effort and the mode are picked', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'manual' });
        expect(selectBox('Effort').className).not.toContain('ant-select-status-warning');
        expect(selectBox('Permission mode').className).not.toContain('ant-select-status-warning');
        expect(screen.getByLabelText('Task folder').closest('.ant-input-outlined')!.className)
            .toContain('ant-input-status-warning');
    });

    it('marks nothing once all four have been given', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'manual', folder: '/exchange' });
        expect(selectBox('Effort').className).not.toContain('ant-select-status-warning');
        expect(selectBox('Permission mode').className).not.toContain('ant-select-status-warning');
        expect(screen.getByLabelText('Task folder').closest('.ant-input-outlined')!.className)
            .not.toContain('ant-input-status-warning');
    });

    it('shows how to select the DCMS root for the task folder', () => {
        show({});
        expect(screen.getByLabelText('Task folder'))
            .toHaveAttribute('placeholder', 'Task folder (/ is the DCMS root)');
    });

    it('writes the agent, model and effort together', () => {
        show({ agent: 'agent-1' });
        choose('Agent', 'Runner');
        expect(onChange).toHaveBeenCalledWith({
            agent: 'agent-2', harness: 'codex', profileId: undefined, model: 'gpt-5.1-codex', effort: 'medium', permission: undefined,
        });
    });

    it('asks a Shutdown node nothing', () => {
        show({}, 'shutdown');
        expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Effort' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Permission mode' })).toBeNull();
        expect(screen.queryByLabelText('Task folder')).toBeNull();
        expect(screen.queryByLabelText('Scheduled for')).toBeNull();
    });

    it('asks a Scheduler for its datetime and for nothing else', () => {
        show({}, 'scheduler', '2026-09-03T22:00');
        expect(screen.getByLabelText('Scheduled for')).toHaveValue('2026-09-03T22:00');
        expect(screen.queryByRole('button', { name: 'Agent' })).toBeNull();
        expect(screen.queryByLabelText('Task folder')).toBeNull();
    });

    it('marks a Scheduler that names no datetime', () => {
        show({}, 'scheduler');
        expect(screen.getByLabelText('Scheduled for').closest('.ant-input-outlined')!.className)
            .toContain('ant-input-status-warning');
    });

    it('writes the datetime that is picked', () => {
        show({}, 'scheduler');
        fireEvent.change(screen.getByLabelText('Scheduled for'), { target: { value: '2026-09-03T22:00' } });
        expect(onSchedule).toHaveBeenCalledWith('2026-09-03T22:00', '');
    });

    it('saves recurring times and preserves the time when changing frequency', () => {
        show({}, 'scheduler');
        choose('Schedule mode', 'Daily');
        expect(screen.queryByLabelText('Day of week')).toBeNull();
        fireEvent.change(screen.getByLabelText('Time'), { target: { value: '08:25' } });
        expect(onSchedule).toHaveBeenLastCalledWith('daily 08:25', '');
        choose('Schedule mode', 'Weekly');
        choose('Day of week', 'Friday');
        expect(onSchedule).toHaveBeenLastCalledWith('weekly Fri 08:25', '');
        choose('Schedule mode', 'Monthly');
        choose('Day of month', 'Day 5');
        expect(onSchedule).toHaveBeenLastCalledWith('monthly 5 08:25', '');
        fireEvent.change(screen.getByLabelText('Time'), { target: { value: '' } });
        expect(onSchedule).toHaveBeenLastCalledWith('', '');
        choose('Schedule mode', 'Fixed duration');
        expect(screen.queryByLabelText('Time')).toBeNull();
        expect(screen.getByLabelText('Duration')).toHaveValue('');
    });

    it('shows the saved calendar fields and warns about short months', () => {
        show({}, 'scheduler', 'monthly 31 09:00');
        expect(selectBox('Schedule mode')).toHaveTextContent('Monthly');
        expect(selectBox('Day of month')).toHaveTextContent('Day 31');
        expect(screen.getByLabelText('Time')).toHaveValue('09:00');
        expect(screen.getByText(/Months without day 31/)).toBeVisible();
        expect(onSchedule).not.toHaveBeenCalled();
    });

    it('keeps a selected weekday while the time is empty', () => {
        show({}, 'scheduler');
        choose('Schedule mode', 'Weekly');
        choose('Day of week', 'Thursday');
        expect(onSchedule).toHaveBeenLastCalledWith('', '');
        fireEvent.change(screen.getByLabelText('Time'), { target: { value: '00:00' } });
        expect(onSchedule).toHaveBeenLastCalledWith('weekly Thu 00:00', '');
    });

    it('switches to a fixed duration, saves the wait, then switches back', () => {
        show({}, 'scheduler', '2026-09-03T22:00');
        choose('Schedule mode', 'Fixed duration');
        expect(onSchedule).toHaveBeenLastCalledWith('', '');
        expect(screen.queryByLabelText('Scheduled for')).toBeNull();
        const duration = screen.getByLabelText('Duration');
        fireEvent.change(duration, { target: { value: '1h30m' } });
        fireEvent.blur(duration);
        expect(onSchedule).toHaveBeenLastCalledWith('', '1h30m');
        choose('Schedule mode', 'Date time');
        expect(onSchedule).toHaveBeenLastCalledWith('', '');
        expect(screen.getByLabelText('Scheduled for')).toBeInTheDocument();
    });

    it('keeps an invalid duration marked without replacing the saved schedule', () => {
        show({}, 'scheduler');
        choose('Schedule mode', 'Fixed duration');
        onSchedule.mockClear();
        const duration = screen.getByLabelText('Duration');
        fireEvent.change(duration, { target: { value: '-2h' } });
        fireEvent.blur(duration);
        expect(onSchedule).not.toHaveBeenCalled();
        expect(duration.className).toContain('ant-input-status-warning');
    });

    it('saves references in duration and datetime modes', () => {
        show({}, 'scheduler');
        choose('Schedule mode', 'Fixed duration');
        const duration = screen.getByLabelText('Duration');
        fireEvent.change(duration, { target: { value: '{{input.seconds}}s' } });
        fireEvent.blur(duration);
        expect(onSchedule).toHaveBeenLastCalledWith('', '{{input.seconds}}s');
        choose('Schedule mode', 'Date time from a value');
        const datetime = screen.getByLabelText('Scheduled for');
        fireEvent.change(datetime, { target: { value: '{{workflow.scheduledAt}}' } });
        fireEvent.blur(datetime);
        expect(onSchedule).toHaveBeenLastCalledWith('{{workflow.scheduledAt}}', '');
    });

    it('writes the effort that is picked', () => {
        show({ agent: 'agent-1' });
        choose('Effort', 'High');
        expect(onChange).toHaveBeenCalledWith({ effort: 'high' });
    });

    it('asks a flow node that is nobody\u2019s where it is all the same', () => {
        show({ folder: '/exchange' });
        const box = screen.getByLabelText('Task folder');
        expect(box).not.toBeDisabled();
        expect(box).toHaveValue('/exchange');

        fireEvent.change(box, { target: { value: '/exchange/dashboard' } });
        expect(onChange).toHaveBeenCalledWith({ folder: '/exchange/dashboard' });
    });

    it('marks no folder as missing on a flow node nobody plays', () => {
        show({});
        expect(screen.getByLabelText('Task folder').closest('.ant-input-outlined')!.className)
            .not.toContain('ant-input-status-warning');
    });

    it('leaves the permission mode empty for a flow node that names none', () => {
        show({ agent: 'agent-1', effort: 'high' });
        const box = selectBox('Permission mode');
        expect(box.querySelector('.ant-select-placeholder')).toHaveTextContent('Permission');
        expect(box.querySelector('.ant-select-content-value')).toBeNull();
        expect(box).not.toHaveTextContent('Manual Live');
    });

    it('writes the permission mode that is picked', () => {
        show({ agent: 'agent-1', effort: 'high' });
        choose('Permission mode', 'Bypass permissions');
        expect(onChange).toHaveBeenCalledWith({ permission: 'bypassPermissions' });
    });

    it.each(['agent-1', 'agent-2'])('writes Auto when the task agent %s offers it', agent => {
        show({ agent });
        choose('Permission mode', 'Auto');
        expect(onChange).toHaveBeenCalledWith({ permission: 'auto' });
    });

    it('shows a mode the deployment no longer offers', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'someOtherMode' });
        expect(selectBox('Permission mode')).toHaveTextContent('some');
    });

    it('keeps the agent, the effort and the permission mode on one line', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'manual' });
        const row = selectBox('Agent').closest('div[class*="metaRow"]')!;
        expect(row.contains(selectBox('Effort'))).toBe(true);
        expect(row.contains(selectBox('Permission mode'))).toBe(true);
    });

    it('shows the permission mode by its short name', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'bypassPermissions' });
        expect(selectBox('Permission mode')).toHaveTextContent('bypass');
        expect(selectBox('Permission mode')).not.toHaveTextContent('Bypass permissions');
    });

    it('shows manualLive as live', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'manualLive' });
        expect(selectBox('Permission mode')).toHaveTextContent('live');
    });

    // fixer follows a reference only when it carries one, and a flow node's folder is a reference.
    it('stores a typed folder as a DCMS link', () => {
        show({ agent: 'agent-1', effort: 'high' });
        fireEvent.change(screen.getByLabelText('Task folder'), { target: { value: 'exchange' } });
        expect(onChange).toHaveBeenCalledWith({ folder: '/exchange' });
    });

    it('keeps the trailing slash available for typing the next folder name', () => {
        show({ folder: '/exchange' });
        const box = screen.getByLabelText('Task folder');
        fireEvent.change(box, { target: { value: '/exchange/' } });
        expect(onChange).toHaveBeenCalledWith({ folder: '/exchange' });
        expect(box).toHaveValue('/exchange/');
        fireEvent.blur(box);
        expect(box).toHaveValue('/exchange');
    });

    it('takes the line out when the box is emptied', () => {
        show({ agent: 'agent-1', effort: 'high', folder: '/exchange' });
        fireEvent.change(screen.getByLabelText('Task folder'), { target: { value: '' } });
        expect(onChange).toHaveBeenCalledWith({ folder: undefined });
    });

    // which is shorter than typing a path and cannot misspell one.
    describe('a file dragged onto the folder box', () => {

        const dragOf = (path: string, isDirectory: boolean): DataTransfer => {
            const store: Record<string, string> = {};
            const data = {
                get types() { return Object.keys(store); },
                setData: (type: string, value: string) => { store[type] = value; },
                getData: (type: string) => store[type] ?? '',
                effectAllowed: 'none',
                dropEffect: 'none',
            } as unknown as DataTransfer;
            writeDraggedFiles(data, [{ path, isDirectory }]);
            return data;
        };

        const folderBox = () => screen.getByLabelText('Task folder');

        it('fills the box with a dropped folder', () => {
            show({ agent: 'agent-1', effort: 'high' });
            fireEvent.drop(folderBox(), { dataTransfer: dragOf('exchange/dashboard', true) });
            expect(onChange).toHaveBeenCalledWith({ folder: '/exchange/dashboard' });
        });

        it('fills it with the folder holding a dropped file', () => {
            show({ agent: 'agent-1', effort: 'high' });
            fireEvent.drop(folderBox(), { dataTransfer: dragOf('exchange/dashboard/README.md', false) });
            expect(onChange).toHaveBeenCalledWith({ folder: '/exchange/dashboard' });
        });

        // An empty field leaves the task folder unset.
        it('stores the DCMS root as "/" for a file dropped from that directory', () => {
            show({ agent: 'agent-1', effort: 'high' });
            fireEvent.drop(folderBox(), { dataTransfer: dragOf('notes.md', false) });
            expect(onChange).toHaveBeenCalledWith({ folder: '/' });
        });

        it('marks the box while the drag is over it, and unmarks it on the way out', () => {
            show({ agent: 'agent-1', effort: 'high' });
            const taken = fireEvent.dragOver(folderBox(), { dataTransfer: dragOf('exchange', true) });
            expect(taken).toBe(false);
            expect(document.querySelector('[class*="metaFolderDrop"]')).toBeTruthy();

            fireEvent.dragLeave(folderBox());
            expect(document.querySelector('[class*="metaFolderDrop"]')).toBeFalsy();
        });

        it('leaves a drag that is not the store’s to the browser', () => {
            show({ agent: 'agent-1', effort: 'high' });
            const prose = {
                types: ['text/plain'],
                getData: () => 'some dragged prose',
                setData: () => undefined,
            } as unknown as DataTransfer;

            expect(fireEvent.dragOver(folderBox(), { dataTransfer: prose })).toBe(true);
            fireEvent.drop(folderBox(), { dataTransfer: prose });
            expect(onChange).not.toHaveBeenCalled();
        });
    });
});



describe('the agent a node is played on', () => {
    it('is shown on an AI node, and on no other', () => {
        show({ agent: 'agent-1' });
        expect(selectBox('Agent')).toHaveTextContent('Reviewer');

        onChange.mockClear();
        show({ folder: 'units' }, 'human');
        expect(screen.getAllByRole('button', { name: 'Agent' })).toHaveLength(1);
    });

    // The reasoning levels come from the selected harness.
    it('decides the lists the two selects beside it offer', () => {
        show({ agent: 'agent-2' });
        expect(effortChoices()).toEqual(['Medium']);
    });

    it('clears the previous permission and applies the chosen effort when switching harnesses', () => {
        show({ agent: 'agent-1', model: 'opus', effort: 'high', permission: 'manual', folder: 'units' });
        choose('Agent', 'Runner');
        expect(onChange).toHaveBeenCalledWith({
            agent: 'agent-2', harness: 'codex', profileId: undefined, model: 'gpt-5.1-codex', effort: 'medium', permission: undefined,
        });
    });

    it('highlights the saved effort and keeps permissions when picking another level on the same harness', () => {
        show({ agent: 'agent-1', effort: 'high', permission: 'manual', folder: 'units' });
        fireEvent.click(selectBox('Agent'));
        expect(screen.getByRole('button', { pressed: true })).toHaveAccessibleName('Reviewer · Claude Code / opus · High effort');
        fireEvent.click(screen.getByRole('button', { name: 'Writer · Claude Code / haiku · Low effort' }));
        expect(onChange).toHaveBeenCalledWith({ agent: 'agent-3', harness: 'claude', profileId: undefined, model: 'haiku', effort: 'low' });
    });

    it('shows a node written before managed agents as the harness and the model', () => {
        show({ agent: 'gemini', model: 'flash' });
        expect(selectBox('Agent')).toHaveTextContent('gemini / flash');
        expect(selectBox('Agent')).toHaveAttribute('aria-invalid', 'false');
    });

    it('shows an agent the store does not hold as unknown', () => {
        show({ agent: 'agent-gone' });
        expect(selectBox('Agent')).toHaveTextContent('Missing agent · agent-gone');
        expect(selectBox('Agent')).toHaveAttribute('aria-invalid', 'true');
    });

    it('offers a Pi agent the efforts of its profile model', () => {
        show({ agent: 'agent-4' });
        expect(effortChoices()).toEqual(['Low', 'Medium']);
    });

    it('offers the union across a Pi profile when a task’s model is unavailable', () => {
        show({ agent: 'agent-4', model: 'DeepSeek/gone' });
        expect(effortChoices()).toEqual(['Low', 'Medium']);
    });
});
