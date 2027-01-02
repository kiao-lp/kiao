import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    search: vi.fn().mockResolvedValue(false),
    clearSearch: vi.fn(),
    cancelSearch: vi.fn(),
    searchError: null as string | null,
    searchResults: null as unknown[] | null,
    isSearching: false,
}));

vi.mock('../core/FileSearch-ctx', () => ({ useFileSearchContext: () => state }));

// jsdom has no speech recognition; microphone absent.
vi.mock('../../ui-foundation/voice-input/VoiceInputContext', () => ({
    useVoiceInput: () => ({ language: 'en-US', setLanguage: () => { } }),
}));

import { FileSearchDialog } from './FileSearchDialog';

const dialog = (open = true) => <FileSearchDialog open={open} onOpen={vi.fn()} onClose={vi.fn()} />;

const submit = (text: string) => {
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Search' });
    fireEvent.change(input, { target: { value: text } });
    fireEvent.submit(input.form!);
};

describe('FileSearchDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.searchResults = null;
        state.searchError = null;
    });

    it.each(['ctrlKey', 'metaKey'])('requires Shift with %s to open file search and leaves Find available', (modifier) => {
        const onOpen = vi.fn();
        render(<FileSearchDialog open={false} onOpen={onOpen} onClose={vi.fn()} />);

        expect(fireEvent.keyDown(document, { key: 'f', [modifier]: true })).toBe(true);
        expect(onOpen).not.toHaveBeenCalled();

        expect(fireEvent.keyDown(document, { key: 'F', [modifier]: true, shiftKey: true })).toBe(false);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('passes the raw query to onSearch — the grammar is the server’s to parse', () => {
        render(dialog());

        submit('plan "Plan B" /v\\d+/ -draft');

        expect(state.search).toHaveBeenCalledExactlyOnceWith('plan "Plan B" /v\\d+/ -draft');
    });

    it('clears instead of searching when the field holds nothing but blanks', () => {
        render(dialog());

        submit('   ');

        expect(state.search).not.toHaveBeenCalled();
        expect(state.clearSearch).toHaveBeenCalled();
    });

    it('clears as soon as the field is emptied, without waiting for Enter', () => {
        render(dialog());

        const input = screen.getByPlaceholderText('Search');
        fireEvent.change(input, { target: { value: 'alpha' } });
        expect(state.clearSearch).not.toHaveBeenCalled();
        fireEvent.change(input, { target: { value: '' } });
        expect(state.clearSearch).toHaveBeenCalled();
    });

    it('empties the box when the results close while the dialog is hidden', () => {
        const { rerender } = render(dialog());

        const input = screen.getByPlaceholderText('Search') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'alpha' } });
        state.searchResults = [];
        rerender(dialog(false));
        state.searchResults = null;
        rerender(dialog(false));
        rerender(dialog());
        expect(screen.getByRole('textbox', { name: 'Search' })).toHaveValue('');
    });

    it('leaves a refused query in the box to be fixed', () => {
        const { rerender } = render(dialog());

        const input = screen.getByPlaceholderText('Search') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '/[/' } });
        state.searchError = 'invalid search pattern /[/';
        rerender(dialog());

        expect(input.value).toBe('/[/');
    });

    it('offers a help icon in place of the old mode toggles', () => {
        render(dialog());

        for (const label of ['Match Case', 'Match Whole Word', 'Use Regular Expression']) {
            expect(screen.queryByTitle(label)).toBeNull();
        }
        expect(screen.getByTestId('search-help-icon')).toBeInTheDocument();
        expect(screen.queryByTestId('search-error-icon')).toBeNull();
    });

    it('marks the box and swaps the help icon for the server’s complaint', () => {
        state.searchError = 'invalid search pattern /[/';
        render(dialog());

        expect(document.querySelector('.ant-input-status-error')).not.toBeNull();
        expect(screen.getByTestId('search-error-icon')).toBeInTheDocument();
        expect(screen.queryByTestId('search-help-icon')).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Search' })).toHaveAccessibleDescription('invalid search pattern /[/');
    });
});
