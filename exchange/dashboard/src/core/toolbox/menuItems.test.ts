import { describe, it, expect } from 'vitest';
import { toolboxMenuItems } from './menuItems';
import { HARNESS_PROFILES_TAB_ID, TOOLBOX_TAB_ID } from './panelIds';

describe('toolbox menu items', () => {
    it('offers worker configuration panels and the harness panels returned by the worker', () => {
        const items = toolboxMenuItems([{ value: 'codex', label: 'Codex' }, { value: 'pi', label: 'Pi (Harness)' }]);
        expect(items.map(item => [item.id, item.label, item.panel.label]))
            .toEqual([
                [TOOLBOX_TAB_ID, 'Configuration…', 'Configuration'],
                ['container-profiles', 'Execution profiles…', 'Execution profiles'],
                ['credential-store', 'Credential Store…', 'Credential Store'],
                ['harness-models-codex', 'Codex (harness)…', 'Codex (harness)'],
                [HARNESS_PROFILES_TAB_ID, 'Pi (harness)…', 'Pi (harness)'],
            ]);
        expect(toolboxMenuItems([]).map(item => item.id)).toEqual([TOOLBOX_TAB_ID, 'container-profiles', 'credential-store']);
    });
});
