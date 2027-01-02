import { render, screen } from '@testing-library/react';
import type { MenuProps } from 'antd';
import { describe, expect, it, vi } from 'vitest';
import { ApplicationControlsProvider, TopBanner, useApplicationControls } from './ApplicationControls';
import { EmbeddedDocumentProvider } from '../documents/EmbeddedDocument-ctx';

vi.mock('../../files/core/FileBrowsingPersistence-ctx', () => ({
    useFileBrowsingPersistenceContext: () => ({ currentFile: null }),
}));
vi.mock('../../files/browser/FileSearchDialog', () => ({ FileSearchDialog: () => null }));
vi.mock('./ToolsDropdown', () => ({
    ToolsDropdown: ({ extraItems }: { extraItems: MenuProps['items'] }) =>
        <div>{extraItems?.map(item => item && 'label' in item ? item.label : null)}</div>,
}));

const Controls = () => <>{useApplicationControls()?.leadingControls}</>;
const items = [{ key: 'plugin-action', label: 'Plugin action' }];

describe('application controls', () => {
    it('shows the active document’s Tools entries and cleans them up on navigation', () => {
        const layout = (children?: React.ReactNode) => <ApplicationControlsProvider>
            <Controls />
            {children}
        </ApplicationControlsProvider>;
        const { rerender } = render(layout(<TopBanner additionalToolsItems={items} />));
        expect(screen.getByText('Plugin action')).toBeVisible();

        rerender(layout(<EmbeddedDocumentProvider><TopBanner additionalToolsItems={items} /></EmbeddedDocumentProvider>));
        expect(screen.queryByText('Plugin action')).toBeNull();
    });
});
