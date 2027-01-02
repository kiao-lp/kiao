import { useState, type ComponentPropsWithoutRef } from 'react';
import { MarkdownTableResizers } from './MarkdownTableResizers';

export function MarkdownTable(props: ComponentPropsWithoutRef<'table'>) {
    const [table, setTable] = useState<HTMLTableElement | null>(null);

    return <>
        <table {...props} ref={setTable} />
        <MarkdownTableResizers container={table} />
    </>;
}
