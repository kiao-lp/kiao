import { describe, it, expect } from 'vitest';
import { toolboxPanelItems } from './menuItems';
import { HARNESS_PROFILES_TAB_ID, TOOLBOX_TAB_ID } from './panelIds';

describe('toolbox panel items', () => {
    it('registers only the available harness panels and omits them from Tools', () => {
        const items = toolboxPanelItems([{ value: 'codex', label: 'Codex' }, { value: 'pi', label: 'Pi (Harness)' }]);
        expect(items.filter(item => item.showInMenu === false).map(item => [item.id, item.panel.label])).toEqual([
            ['harness-models-codex', 'Codex (harness)'],
            [HARNESS_PROFILES_TAB_ID, 'Pi (harness)'],
        ]);
        const builtInToolIds = [TOOLBOX_TAB_ID, 'container-profiles', 'credential-store'];
        expect(items.filter(item => item.showInMenu !== false).map(item => item.id)).toEqual(builtInToolIds);
        expect(toolboxPanelItems([]).map(item => item.id)).toEqual(builtInToolIds);
    });
});
