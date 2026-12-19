import { describe, it, expect } from 'vitest';
import { plugin } from './index';

describe('code-adjacent-architecture plugin', () => {
    it('keeps the saved toolbar position and leaves source management to the panel', () => {
        expect(plugin.id).toBe('code-adjacent-architecture');
        expect(plugin.toolBars).toMatchObject([{ id: 'decisions', title: 'Architecture', defaultBar: 'center' }]);
        expect(plugin).not.toHaveProperty('toolsMenuItems');
    });
});
