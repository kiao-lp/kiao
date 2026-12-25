import { describe, it, expect } from 'vitest';
import { HARNESS_USAGE_CAPABILITY, PROFILE_TERMINAL_CAPABILITY } from '@kiao-dashboard-core';
import { plugin } from './index';
import { ProfileTerminalAction } from './terminals/ProfileTerminalAction';
import { AGENTIC_RESOURCES_PANEL_ID, BOARD_SETTINGS_TAB_ID, BOARD_TAB_ID, RUNNERS_TAB_ID } from './constants';

describe('hybridflow plugin', () => {
    it('opens the board and node route in the Board panel', () => {
        expect(plugin.appRoutes?.map(({ prefix, panel, menu }) => ({ prefix, panel, menu }))).toEqual([
            { prefix: '/hybridflow/boards', panel: BOARD_TAB_ID, menu: undefined },
        ]);
    });

    it('claims no file type at all', () => {
        expect(plugin.fileConfigFor).toBeUndefined();
        expect(plugin.fileExtensions).toBeUndefined();
    });

    it('offers the terminal action to the execution profile editor', () => {
        expect(plugin.capabilities?.[PROFILE_TERMINAL_CAPABILITY]).toBe(ProfileTerminalAction);
    });

    it('keeps its tool bar tabs, boards included', () => {
        expect((plugin.toolBars ?? []).map(tab => tab.title))
            .toEqual(['Board', 'Flow node', 'Board settings', 'Workflow', 'Chain runs', 'Boards', 'Conversations', 'Terminal']);
        expect(plugin.capabilities?.[HARNESS_USAGE_CAPABILITY]).toHaveProperty('Sections');
    });

    it('keeps board editing available when conversation execution is disabled', () => {
        const config = { plugins: ['hybridflow'], gitEnabled: true, chatEnabled: false };
        expect(plugin.toolBars?.filter(tab => tab.isEnabled?.(config) ?? true).map(tab => tab.title))
            .toEqual(['Board', 'Flow node', 'Board settings', 'Workflow', 'Boards']);
    });

    it('offers the resource catalogue and runners in the Tools menu', () => {
        expect((plugin.toolsMenuItems ?? []).map(item => [item.id, item.label, item.panel.label]))
            .toEqual([
                [AGENTIC_RESOURCES_PANEL_ID, 'Agentic resources…', 'Agentic resources'],
                [RUNNERS_TAB_ID, 'Runners…', 'Runners'],
            ]);
    });

    it('offers a movable board panel in the central area by default', () => {
        const board = plugin.toolBars?.find(tab => tab.id === BOARD_TAB_ID);
        expect(board?.defaultBar).toBe('center');
        expect(board?.pinned).toBeFalsy();
        expect(board?.additionalPanels).toBeDefined();
        const settings = plugin.toolBars?.find(tab => tab.id === BOARD_SETTINGS_TAB_ID);
        expect(settings?.defaultBar).toBe('right');
        expect(settings?.pinned).toBeFalsy();
        expect(plugin.toolBars?.find(tab => tab.title === 'Terminal')?.defaultBar).toBe('right');
    });
});
