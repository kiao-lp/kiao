import React from 'react';
import { expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from 'src/test/render';
import { CardList } from '@kiao-dashboard-core';
import ChatForm from './ChatForm';

vi.mock('src/core/ui-foundation/theme/ThemeContext', async importOriginal => ({
    ...(await importOriginal<typeof import('src/core/ui-foundation/theme/ThemeContext')>()),
    useTheme: () => ({ theme: 'dark' }),
}));

function show(overrides: Partial<React.ComponentProps<typeof ChatForm>> = {}) {
    const props = { message: 'Plan the review', connected: true, onSubmit: vi.fn(), onDismiss: vi.fn(),
        schema: { type: 'string' as const, title: 'Note' }, ...overrides };
    const card = (next: Partial<typeof props>) => <CardList label="Requested information">
        <ChatForm {...props} {...next} />
    </CardList>;
    const { rerender } = render(card({}));
    return { ...props, update: (changes: Partial<typeof props>) => rerender(card(changes)) };
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));

it('keeps a draft through validation, a collapse and a reconnect, and sends structured data', async () => {
    const { update, onSubmit } = show({
        schema: { type: 'object', properties: {
            note: { type: 'string', minLength: 3 }, reviewers: { type: 'array', items: { type: 'object',
                properties: { name: { type: 'string' } } } },
        }, required: ['note'] },
        uiSchema: { note: { 'ui:widget': 'textarea', 'ui:title': 'Review note' } },
        initialValue: { reviewers: [{ name: 'Lee, Ren' }] },
    });
    const note = await screen.findByRole('textbox', { name: /Review note/ }, { timeout: 5000 });
    expect(note.tagName).toBe('TEXTAREA');
    expect(screen.getByRole('group', { name: 'Plan the review' })).toContainElement(note);
    fireEvent.change(note, { target: { value: 'Hi' } });
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('at least 3');
    fireEvent.click(screen.getByRole('button', { name: 'Your answer' }));
    update({ connected: false });
    fireEvent.click(screen.getByRole('button', { name: 'Your answer' }));
    expect(note).toHaveValue('Hi');
    expect(screen.getByRole('button', { name: 'Send answer' })).toBeDisabled();
    update({ connected: true });
    fireEvent.change(note, { target: { value: 'Hi there' } });
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ reviewers: [{ name: 'Lee, Ren' }], note: 'Hi there' });
    update({ sending: 'submit' });
    expect(screen.getByRole('button', { name: /Sending/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
    update({ error: 'Check the answer.' });
    expect(screen.getByRole('alert')).toHaveTextContent('Check the answer.');
    expect(note).toHaveValue('Hi there');
});

it.each([false, 0, null, ''])('distinguishes the JSON value %j from a dismissal', async initialValue => {
    const { onSubmit, onDismiss } = show({ schema: true, initialValue });
    await screen.findByRole('button', { name: 'JSON' });
    submit();
    expect(onSubmit).toHaveBeenCalledWith(initialValue);
    expect(onDismiss).not.toHaveBeenCalled();
});

it('can dismiss a blank form without supplying a required field', async () => {
    const { onSubmit, onDismiss } = show();
    await screen.findByRole('textbox', { name: 'Note' });
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledOnce();
});

it.each(['object', 'array'] as const)('submits an empty %s only when the schema allows it', async type => {
    const { onSubmit, onDismiss } = show({ schema: { type } });
    await screen.findByRole('button', { name: 'JSON' });
    submit();
    expect(onSubmit).toHaveBeenCalledWith(type === 'object' ? {} : []);
    expect(onDismiss).not.toHaveBeenCalled();
});

it('does not turn a required property or a suggested default into an implicit answer', async () => {
    const { onSubmit, onDismiss } = show({ schema: { type: 'object', required: ['city'], properties: {
        city: { type: 'string', title: 'City', default: 'Paris' },
    } } });
    const city = await screen.findByRole('textbox', { name: 'City' });
    expect(city).toBeRequired();
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('City');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledOnce();
});

it('keeps dismissal available for a form that cannot be loaded', async () => {
    const { onDismiss } = show({ schema: { $ref: '#/missing' } });
    expect(await screen.findByText('This form definition is unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send answer' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledOnce();
});

it('keeps incomplete JSON editable and uses the corrected value in the form', async () => {
    const measure = vi.spyOn(EditorView.prototype, 'requestMeasure').mockImplementation(() => {});
    try {
        const { onSubmit } = show({ initialValue: 'First' });
        const note = await screen.findByRole('textbox', { name: 'Note' });
        fireEvent.change(note, { target: { value: 'Updated' } });
        fireEvent.click(screen.getByRole('button', { name: 'JSON' }));
        const editor = EditorView.findFromDOM(await screen.findByRole('textbox', { name: 'Answer JSON' }))!;
        expect(editor.state.doc.toString()).toBe('"Updated"');
        const replace = (insert: string) => act(() => editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert } }));
        replace('"unfinished');
        submit();
        expect(screen.getByRole('alert')).toHaveTextContent('Finish the answer');
        expect(onSubmit).not.toHaveBeenCalled();
        replace('"Corrected"');
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        fireEvent.click(screen.getByRole('button', { name: 'Form' }));
        expect(await screen.findByRole('textbox', { name: 'Note' })).toHaveValue('Corrected');
        submit();
        expect(onSubmit).toHaveBeenCalledWith('Corrected');
    } finally {
        measure.mockRestore();
    }
});
