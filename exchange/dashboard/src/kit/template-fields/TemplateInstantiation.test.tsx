import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@kiao-dashboard-core', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-core')>()),
    useWorkerClient: () => ({ listFiles: async () => [], getFileJson: async () => [] }),
    useFileDrop: () => ({ dropping: false, dropProps: {} }),
    extractName: (path: string) => path.slice(path.lastIndexOf('/') + 1),
    VoiceTextArea: ({ value, onChange }: { value?: string; onChange?: (e: unknown) => void }) => (
        <textarea data-testid="value-field" value={value} onChange={onChange} />
    ),
}));

import { WorkerClientMockProvider } from 'kiao-worker';
import { globalTemplateStore, TemplateInstantiation } from './index';

const TEMPLATE = {
    name: 'Greeting',
    rootTemplate: { id: 'root', textTemplate: '# Hello ${who:text}!' },
    subTemplates: [],
};

const onInstantiate = vi.fn();
const writeText = vi.fn();

const show = () => render(
    <WorkerClientMockProvider mock={{ workerClient: {} as any }}>
        <TemplateInstantiation
            template={TEMPLATE}
            onInstantiate={onInstantiate}
        />
    </WorkerClientMockProvider>,
);

beforeEach(() => {
    vi.clearAllMocks();
    globalTemplateStore.setHeap({});
    globalTemplateStore.setEnabledMap({});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

describe('TemplateInstantiation', () => {
    it('asks the variables on the left and renders what they make on the right', () => {
        show();

        fireEvent.change(screen.getByTestId('value-field'), { target: { value: 'Alex' } });

        const preview = screen.getByTestId('template-preview');
        expect(preview.querySelector('h1')).toHaveTextContent('Hello Alex!');
    });

    it('hands the markdown source over, on Instantiate and on Copy', () => {
        show();
        fireEvent.change(screen.getByTestId('value-field'), { target: { value: 'Alex' } });

        fireEvent.click(screen.getByRole('button', { name: 'Instantiate' }));
        expect(onInstantiate).toHaveBeenCalledWith('# Hello Alex!');

        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        expect(writeText).toHaveBeenCalledWith('# Hello Alex!');
    });
});
