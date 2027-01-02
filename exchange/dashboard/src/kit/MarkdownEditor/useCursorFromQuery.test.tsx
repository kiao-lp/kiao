import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useHref, useLocation } from 'react-router-dom';
import { useCursorFromQuery } from './useCursorFromQuery';

const viewFor = (length: number) => ({
    state: { doc: { length } },
    dispatch: vi.fn(),
    focus: vi.fn(),
});

const draw = (view: any, search: string, enabled = true) => render(
    <MemoryRouter basename="/dashboard" initialEntries={[`/dashboard/units/abc/cadre.md.blog.md${search}#text=heading`]}>
        <Probe view={view} enabled={enabled} />
    </MemoryRouter>,
);

const Probe: React.FC<{ view: any; enabled: boolean }> = ({ view, enabled }) => {
    useCursorFromQuery(view, enabled);
    const href = useHref(useLocation());
    return <output aria-label="Address">{href}</output>;
};

describe('useCursorFromQuery', () => {
    it('puts the caret at the end and consumes the query', () => {
        const view = viewFor(120);

        draw(view, '?cursor=end&tool=tags');

        expect(view.dispatch).toHaveBeenCalledWith(
            { selection: { anchor: 120 }, scrollIntoView: true });
        expect(view.focus).toHaveBeenCalled();
        expect(screen.getByLabelText('Address')).toHaveTextContent('/dashboard/units/abc/cadre.md.blog.md?tool=tags#text=heading');
    });

    it('leaves the caret alone without the query, without a view, or when off', () => {
        const plain = viewFor(50);
        draw(plain, '');
        expect(plain.dispatch).not.toHaveBeenCalled();

        const noView = viewFor(50);
        draw(null, '?cursor=end');
        expect(noView.dispatch).not.toHaveBeenCalled();

        const disabled = viewFor(50);
        draw(disabled, '?cursor=end', false);
        expect(disabled.dispatch).not.toHaveBeenCalled();
    });
});
