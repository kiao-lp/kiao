import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from 'src/test/render';
import { harnessOptions } from 'src/test/harnesses';
import type { HarnessProfileOffer } from 'kiao-worker';
import type { AgentDto } from '../types';
import { AgentMatrixDialog } from './AgentMatrixDialog';

const low = { value: 'low', label: 'Low' };
const medium = { value: 'medium', label: 'Medium' };
const high = { value: 'high', label: 'High' };
const off = { value: 'off', label: 'Off' };
const profile: HarnessProfileOffer = {
    id: 'work', name: 'Work', revision: 1, installationId: 'pi-1', connections: [],
    defaultModel: 'provider/second', status: 'ready', secretStates: {},
    models: [
        { value: 'provider/first', label: 'First', provider: 'provider', modelId: 'first', efforts: [low], capabilities: {} },
        { value: 'provider/second', label: 'Second', provider: 'provider', modelId: 'second', efforts: [off, high], capabilities: {} },
    ],
};
const pi = harnessOptions({ value: 'pi', label: 'Pi', models: [], efforts: [], profiles: [profile] });
const claude = harnessOptions({
    models: [{ value: 'haiku', label: 'Haiku', efforts: [low, medium] }, { value: 'opus', label: 'Opus' }],
    efforts: [high, { value: 'future', label: 'Future' }],
    activeModels: ['opus', 'haiku'], defaultModel: 'haiku',
});

const publishedAgent = (id: string, name: string, harnesses = ['claude']): AgentDto => ({
    id, name, harnesses, revision: 1, createdAt: '', updatedAt: '',
    published: {
        agentId: id, name, harnesses, version: '1.0.0',
        commit: 'a'.repeat(40), publishedAt: '',
    },
});

const agents = [
    publishedAgent('reviewer', 'Reviewer'),
    publishedAgent('pi-agent', 'Pi agent', ['claude', 'pi']),
];

const renderDialog = (onConfirm = vi.fn()) => render(
    <AgentMatrixDialog
        title="New conversation"
        harnesses={[claude, pi]}
        agents={agents}
        onCancel={() => {}}
        onConfirm={onConfirm}
    />,
);

describe('AgentMatrixDialog', () => {
    it('offers only the model’s levels, falling back to the harness catalogue with its original order and labels', () => {
        renderDialog();
        const row = within(screen.getByRole('rowheader', { name: 'Reviewer' }).closest('tr')!);
        const buttons = row.getAllByRole('button');
        expect(buttons.map(button => button.textContent)).toEqual(['Low', 'Med', 'High', 'Future']);
        expect(buttons[1]).toHaveAccessibleName('Reviewer · Claude Code / haiku · Medium effort');
        expect(buttons[2]).toHaveAccessibleName('Reviewer · Claude Code / opus · High effort');
        expect(row.getByText('Unsupported')).toBeVisible();
    });

    it('submits the selected profile and a level from its default model in one click', async () => {
        const onConfirm = vi.fn();
        renderDialog(onConfirm);

        expect(screen.queryByRole('button', { name: 'Pi agent · Pi / Work · Low effort' })).toBeNull();
        fireEvent.click(await screen.findByRole('button', { name: 'Pi agent · Pi / Work · Off effort' }));

        expect(onConfirm).toHaveBeenCalledWith({ agent: 'pi-agent', harness: 'pi', profileId: 'work', model: undefined, effort: 'off' }, false);
        expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    });

    it('leaves effort to the harness when no levels are reported', () => {
        const onConfirm = vi.fn();
        render(<AgentMatrixDialog title="New conversation" agents={agents} onCancel={vi.fn()} onConfirm={onConfirm}
            harnesses={[harnessOptions({ efforts: [], defaultModel: 'haiku' })]} />);
        fireEvent.click(screen.getByRole('button', { name: 'Reviewer · Claude Code / haiku · Default effort' }));
        expect(onConfirm).toHaveBeenCalledWith({ agent: 'reviewer', harness: 'claude', model: 'haiku', effort: undefined }, false);
    });

    it('requires a new choice if a selected level disappears before confirmation', () => {
        const onConfirm = vi.fn();
        const props = {
            title: 'Fork', confirmLabel: 'Fork conversation', agents, onCancel: vi.fn(), onConfirm,
            initial: { agent: 'reviewer', harness: 'claude', model: 'haiku', effort: 'medium' },
        };
        const { rerender } = render(<AgentMatrixDialog {...props} harnesses={[claude]} />);
        expect(screen.getByRole('button', { pressed: true })).toHaveTextContent('Med');
        rerender(<AgentMatrixDialog {...props} harnesses={[{ ...claude, models: [{ ...claude.models[0], efforts: [low] }] }]} />);
        const confirm = screen.getByRole('button', { name: 'Fork conversation' });
        expect(confirm).toBeDisabled();
        expect(screen.queryByRole('button', { pressed: true })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Reviewer · Claude Code / haiku · Low effort' }));
        expect(onConfirm).not.toHaveBeenCalled();
        fireEvent.click(confirm);
        expect(onConfirm).toHaveBeenCalledWith({ ...props.initial, effort: 'low' }, false);
    });

    it('shows progress on the submitted choice and locks the matrix until it settles', async () => {
        let finish!: () => void;
        const onConfirm = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
        renderDialog(onConfirm);

        const selected = await screen.findByRole('button', { name: 'Reviewer · Claude Code / haiku · Medium effort' });
        const other = screen.getByRole('button', { name: 'Reviewer · Claude Code / haiku · Low effort' });
        fireEvent.click(selected);

        expect(onConfirm).toHaveBeenCalledWith({ agent: 'reviewer', harness: 'claude', model: 'haiku', effort: 'medium' }, false);
        expect(selected).toHaveAttribute('aria-pressed', 'true');
        expect(other).toHaveAttribute('aria-pressed', 'false');
        expect(selected).toHaveAttribute('aria-busy', 'true');
        expect(other).toHaveAttribute('aria-busy', 'false');
        expect(other).toBeDisabled();
        expect(screen.getByRole('status')).toHaveTextContent('Applying agent selection…');
        fireEvent.click(other);
        expect(onConfirm).toHaveBeenCalledTimes(1);

        await act(async () => { finish(); });
        expect(selected).toHaveAttribute('aria-busy', 'false');
        expect(other).toBeEnabled();
    });
});
