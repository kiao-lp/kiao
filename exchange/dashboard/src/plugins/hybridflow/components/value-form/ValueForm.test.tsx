import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from 'src/test/render';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import ValueForm from './ValueForm';
import { formContract } from './validation';

function edit(schema: JsonSchema, value: unknown, objectOnly = false) {
    const change = vi.fn();
    function Host() {
        const [text, setText] = useState(JSON.stringify(value) ?? '');
        return <ValueForm label="Answer" schema={schema} text={text} objectOnly={objectOnly} onChange={next => {
            change(next === '' ? undefined : JSON.parse(next));
            setText(next);
        }} />;
    }
    render(<Host />);
    return change;
}

function chooseAnswerType(name: string, option: string) {
    const select = screen.getByRole('combobox', { name }).closest('.ant-select')!;
    fireEvent.mouseDown(select.querySelector('.ant-select-content')!);
    fireEvent.click(screen.getByText(option, { selector: '.ant-select-item-option-content' }));
}

it('shows authored titles and field labels without repeating the group name', () => {
    const group = { label: 'Board values', text: '{}', objectOnly: true };
    const schema = { type: 'object' as const, properties: { topic: { type: 'string' as const, title: 'Review topic' } } };
    const { rerender } = render(<ValueForm {...group} schema={schema} />);
    expect(screen.queryByText('Board values')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Review topic' })).toBeVisible();

    rerender(<ValueForm {...group} schema={{}} />);
    expect(screen.queryByText('Board values')).toBeNull();
    expect(screen.getByRole('group', { name: 'Board values' })).toBeVisible();

    rerender(<ValueForm {...group} schema={{ ...schema, title: 'Review preferences' }} />);
    expect(screen.getByText('Review preferences')).toBeVisible();
});

it('edits one property without saving form defaults or removing stored properties', async () => {
    const changed = edit({ type: 'object', properties: {
        title: { type: 'string' }, copies: { type: 'integer', default: 12 },
    } }, { title: 'One', old: { status: null, enabled: false, count: 0 } });
    expect(changed).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Two' } });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith({ title: 'Two', old: { status: null, enabled: false, count: 0 } }));
});

it('uses shared presentation for referenced fields in edit and result views', () => {
    const schema: JsonSchema = { type: 'object', properties: {
        note: { $ref: '#/$defs/note' }, accepted: { type: 'boolean', enum: [true, false] },
    }, $defs: { note: { type: 'string', title: 'Note' } } };
    const uiSchema = { 'ui:order': ['note', '*'], 'ui:definitions': {
        '#/$defs/note': { 'ui:title': 'Review comments', 'ui:widget': 'textarea' },
    } };
    const props = { schema, uiSchema, text: '{"accepted":false,"note":"Revise","old":0}', label: 'Review' };
    const { rerender, container } = render(<ValueForm {...props} />);
    expect(screen.getByRole('textbox', { name: 'Review comments' }).tagName).toBe('TEXTAREA');
    rerender(<ValueForm {...props} readOnly />);
    expect(Array.from(container.querySelectorAll('dt'), field => field.textContent)).toEqual(['Review comments', 'Accepted', 'Old']);
    expect(screen.getByText('No')).toBeVisible();
    expect(screen.getByText('0')).toBeVisible();
});

it('lets people add named fields and list entries to a group with an open schema', async () => {
    const changed = edit({}, {}, true);
    fireEvent.change(screen.getByRole('textbox', { name: 'New field name' }), { target: { value: 'Guests' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith({ Guests: '' }));
    const guests = within(screen.getByRole('group', { name: 'Guests' }));
    chooseAnswerType('Guests answer type', 'List');
    fireEvent.click(guests.getByRole('button', { name: 'Add item' }));
    fireEvent.change(guests.getByRole('textbox', { name: 'Item 1' }), { target: { value: 'Jo' } });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith({ Guests: ['Jo'] }));
});

it('gives each tuple position its own named control and validates the original definition', async () => {
    const schema: JsonSchema = {
        type: 'array', prefixItems: [{ type: 'string', title: 'Venue' }, { type: 'integer', title: 'Seats' }],
        items: false, minItems: 2,
    };
    const changed = edit(schema, ['Hall', 2]);
    fireEvent.change(screen.getByRole('spinbutton', { name: /Seats/ }), { target: { value: '3' } });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(['Hall', 3]));
    expect(formContract(schema)?.validate(['Hall', 'three']).errors).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
});

it('shows a saved value and can retry a missing definition without editing', () => {
    const retry = vi.fn();
    const changed = vi.fn();
    render(<ValueForm label="Result" text='{"optedIn":false,"attempts":0}' onChange={changed} retry={retry} />);
    expect(screen.getByText('Opted In')).toBeVisible();
    expect(screen.getByText('No')).toBeVisible();
    expect(screen.getByText('0')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(changed).not.toHaveBeenCalled();
});

it('can choose an explicit empty value on a nullable field while preserving other answers', async () => {
    const changed = edit({ type: 'object', properties: { note: { type: ['string', 'null'] } } }, { note: 'Later', extra: false });
    chooseAnswerType('Note answer type', 'No value');
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith({ note: null, extra: false }));
    expect(screen.getByRole('combobox', { name: 'Note answer type' }).closest('.ant-select')).toHaveTextContent('No value');
});

it('can fill a list with no declared item type', async () => {
    const changed = edit({ type: 'array', title: 'Guests' }, []);
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Item 1' }), { target: { value: 'Lee' } });
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith(['Lee']));
});

it('shows a saved empty answer when a nullable value first opens', () => {
    const changed = edit({ type: ['string', 'null'] }, null);
    expect(screen.getByRole('combobox', { name: 'Answer answer type' }).closest('.ant-select')).toHaveTextContent('No value');
    expect(changed).not.toHaveBeenCalled();
});

it('lets a person remove an old field that the current form no longer accepts', async () => {
    const changed = edit({ type: 'object', properties: { title: { type: 'string' } }, additionalProperties: false },
        { title: 'Review', formerReviewer: 'Sam' });
    expect(screen.getByText('Sam')).toBeVisible();
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Former Reviewer' }));
    await waitFor(() => expect(changed).toHaveBeenLastCalledWith({ title: 'Review' }));
});

describe('form validation dialect', () => {
    it.each([
        'http://json-schema.org/draft-04/schema#', 'http://json-schema.org/draft-06/schema#',
        'http://json-schema.org/draft-07/schema#', 'https://json-schema.org/draft/2019-09/schema',
        'https://json-schema.org/draft/2020-12/schema',
    ])('validates an explicit %s', dialect => {
        const contract = formContract({ $schema: dialect, type: 'integer' });
        expect(contract?.validate(0).errors).toEqual([]);
        expect(contract?.validate('zero').errors).toHaveLength(1);
    });
    it('recognizes boolean and unavailable schemas', () => {
        expect(formContract(true)?.validate(null).errors).toEqual([]);
        expect(formContract(false)?.validate(null).errors).toHaveLength(1);
        expect(formContract({ $ref: 'https://example.com/missing' })).toBeNull();
    });
});
