import { useMemo, useState } from 'react';
import { MarkdownTableResizers } from '@kiao-dashboard-core';
import { markdownToHtml } from '../lib/markdown-to-html';

export function DiagramMarkdown({ children, className }: { children: string; className?: string }) {
    const [container, setContainer] = useState<HTMLDivElement | null>(null);
    const html = useMemo(() => markdownToHtml(children), [children]);

    return <>
        <div className={className} ref={setContainer} dangerouslySetInnerHTML={{ __html: html }} />
        {html.includes('<table>') && <MarkdownTableResizers container={container} />}
    </>;
}
