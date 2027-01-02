import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Alert } from 'antd';
import {
    defaultValueCtx, Editor, editorViewCtx, editorViewOptionsCtx, preserveSourceCtx, rootCtx,
} from '@milkdown/kit/core';
import { commonmark, remarkUnsupportedPlugin, syncHeadingIdPlugin } from '@milkdown/kit/preset/commonmark';
import { gfm } from '@milkdown/kit/preset/gfm';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { history } from '@milkdown/kit/plugin/history';
import { listener, listenerConfigCtx, listenerCtx } from '@milkdown/kit/plugin/listener';
import { insert, insertPos, setMarkdown } from '@milkdown/kit/utils';
import { DOMSerializer, type Node } from '@milkdown/kit/prose/model';
import { TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import type { NodeView } from '@milkdown/kit/prose/view';
import { holdsMarkdownLinks, MARKDOWN_COLUMN_HANDLE_SELECTOR, MarkdownTableResizers, readMarkdownLinks } from '@kiao-dashboard-core';
import { markdownFrontMatter } from '@kiao-dashboard-kit/markdown';
import { markdownHeadings } from '../tableOfContents';
import { FormattingBar } from './FormattingBar';
import '@milkdown/kit/prose/view/style/prosemirror.css';
import '@milkdown/kit/prose/tables/style/tables.css';
import './visual.css';

export interface VisualEditorRef {
    content: HTMLElement | null;
    insertBlock: (text: string) => void;
    goToLine: (line: number) => void;
}

interface VisualEditorProps {
    ref: Ref<VisualEditorRef>;
    value: string;
    onChange: (markdown: string) => void;
    resolveImage: (src: string) => string | Promise<string>;
}

function visualTableNodeView(node: Node): NodeView {
    const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node));
    const content = contentDOM === dom ? dom.appendChild(document.createElement('div')) : contentDOM!;

    return {
        dom,
        contentDOM: content,
        // The editor owns the cells and their text. The temporary controls and colgroup sit outside that content.
        ignoreMutation: mutation => mutation.type !== 'selection' && !content.contains(mutation.target),
        stopEvent: event => event.target instanceof Element && event.target.closest(MARKDOWN_COLUMN_HANDLE_SELECTOR) !== null,
    };
}

export default function VisualEditor({ ref, value, onChange, resolveImage }: VisualEditorProps) {
    const root = useRef<HTMLDivElement>(null);
    const [session, setSession] = useState<{ editor: Editor; state: EditorState }>();
    const [failed, setFailed] = useState(false);
    const editor = session?.editor;
    const header = markdownFrontMatter(value)?.raw ?? (value.startsWith('\uFEFF') ? '\uFEFF' : '');
    const body = value.slice(header.length);
    const currentBody = useRef(body);

    const publish = useEffectEvent((markdown: string) => {
        const newline = value.includes('\r\n') ? '\r\n' : '\n';
        const next = markdown.replace(/\r?\n/g, newline);
        if (next === currentBody.current) return;
        currentBody.current = next;
        const separator = header.length > 1 && !header.endsWith('\n') && next ? newline : '';
        onChange(header + separator + next);
    });

    const loadImage = useEffectEvent(async (image: HTMLImageElement, src: string) => {
        try {
            image.src = await resolveImage(src);
        } catch {
            image.alt ||= 'Image unavailable';
        }
    });

    useEffect(() => {
        const container = root.current!.appendChild(document.createElement('div'));
        let disposed = false;
        const instance = Editor.make()
            .config(ctx => {
                ctx.set(rootCtx, container);
                ctx.set(defaultValueCtx, currentBody.current);
                ctx.set(preserveSourceCtx, true);
                ctx.set(editorViewOptionsCtx, {
                    attributes: { class: 'kiao-prose', 'aria-label': 'Visual Markdown editor', 'aria-multiline': 'true' },
                    nodeViews: {
                        table: visualTableNodeView,
                        table_header: visualTableNodeView,
                        image: node => {
                            const image = document.createElement('img');
                            image.alt = node.attrs.alt;
                            if (node.attrs.title) image.title = node.attrs.title;
                            void loadImage(image, node.attrs.src);
                            return { dom: image };
                        },
                    },
                    handleDOMEvents: {
                        dragover: (_, event) => {
                            if (!holdsMarkdownLinks(event.dataTransfer)) return false;
                            event.preventDefault();
                            return true;
                        },
                        drop: (view, event) => {
                            const markdown = readMarkdownLinks(event.dataTransfer);
                            if (!markdown) return false;
                            event.preventDefault();
                            event.stopPropagation();
                            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
                            insertPos(markdown, at?.pos ?? view.state.selection.head, true)(ctx);
                            view.focus();
                            return true;
                        },
                    },
                });
                ctx.set(listenerConfigCtx, { debounce: 0 });
                ctx.get(listenerCtx)
                    .markdownUpdated((_, markdown) => { if (!disposed) publish(markdown); })
                    .stateUpdated((_, state) => { if (!disposed) setSession({ editor: instance, state }); });
            })
            .use(commonmark.filter(plugin => plugin !== syncHeadingIdPlugin))
            .use(gfm)
            .use(remarkUnsupportedPlugin)
            .use(clipboard)
            .use(history)
            .use(listener);

        void instance.create().then(() => {
            if (!disposed) setSession({ editor: instance, state: instance.ctx.get(editorViewCtx).state });
        }).catch(error => {
            if (disposed) return;
            console.error('Could not start the visual Markdown editor', error);
            setFailed(true);
        });
        return () => {
            disposed = true;
            container.remove();
            void instance.destroy();
        };
    }, []);

    useLayoutEffect(() => {
        if (!editor || currentBody.current === body) return;
        if (editor.action(setMarkdown(body, { addToHistory: false, deferWhileComposing: false }))) {
            currentBody.current = body;
        } else {
            setFailed(true);
        }
    }, [body, editor]);

    useImperativeHandle(ref, () => ({
        content: root.current,
        insertBlock: text => {
            editor?.action(insert(text));
            editor?.ctx.get(editorViewCtx).focus();
        },
        goToLine: line => {
            if (!editor) return;
            const target = markdownHeadings(value).findIndex(heading => heading.line === line);
            const view = editor.ctx.get(editorViewCtx);
            let index = 0;
            view.state.doc.forEach((node, offset) => {
                if (node.type.name !== 'heading' || index++ !== target) return;
                view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, offset + 1)));
                (view.nodeDOM(offset) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
                view.focus();
            });
        },
    }), [editor, value]);

    return (
        <div className="markdown-visual">
            {failed ? (
                <Alert type="error" showIcon title="The visual editor couldn’t read this document."
                    description="Turn off Visual editor to continue in the source pane." />
            ) : session ? <FormattingBar {...session} /> : <div role="status">Opening visual editor…</div>}
            <div ref={root} className="markdown-visual-page" hidden={failed} />
            {editor && <MarkdownTableResizers container={editor.ctx.get(editorViewCtx).dom} />}
        </div>
    );
}
