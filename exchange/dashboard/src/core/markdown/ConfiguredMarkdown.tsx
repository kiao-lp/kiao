import React, { useCallback, useContext, useMemo, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-async';
import vscDarkPlus from 'react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus';
import vsLight from 'react-syntax-highlighter/dist/esm/styles/prism/vs';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import './markdown.css';

import { themeMode, DEFAULT_KIAO_THEME } from 'kiao-style';
import { ThemeContext } from '../ui-foundation/theme/ThemeContext';
import { usePluginListContext } from '../extensibility/PluginList-ctx';
import { useFileBrowsingPersistenceContext } from '../files/core/FileBrowsingPersistence-ctx';
import { useWorkerClient } from '../files/service/ui';
import { RevealInTreeButton } from '../files/nav-bar/RevealInTreeButton';
import { matchAppRoute, useAppRoutes } from '../app-routes/AppRoutes-ctx';
import { resolveInternalLink, storePathOfHref } from '../navigation/internal-links';
import { resolveMarkdownImage } from './imageSource';
import { ErrorBoundary } from '../ui-foundation/feedback/ErrorBoundary';
import { Mermaid, PlantUML, SvgRenderer, ArchDia, Graph, Hybridflow } from './lazy';
import { diagramRenderers } from './diagramRenderers';
import { AsyncImage, type AsyncImageProps } from '../ui-foundation/media/AsyncImage';
import { BlockFrame } from '../ui-foundation/layout/BlockFrame';
import { CopyHtmlButton } from '../ui-foundation/clipboard/CopyHtmlButton';
import { EditBlockButton } from './components/buttons/EditBlockButton';
import { ExtractBlockButton } from './components/buttons/ExtractBlockButton';
import { MarkdownTable } from './components/MarkdownTable';
import { remarkTaskStatus, renderTaskStatusPre } from './components/MarkdownTaskStatus';
import { rehypeSourceLine, SOURCE_LINE_ATTRIBUTE } from './lib/rehypeSourceLine';
import {
    MARKDOWN_COLUMN_WIDTHS_SELECTOR, MARKDOWN_TABLE_SOURCE_ATTRIBUTE, remarkMarkdownTables,
} from './lib/tableColumns';
import { remarkKiaoDiagramRestore, remarkKiaoDiagramHideCompanion } from './lib/kiaoDiagramRemark';
import type { Theme } from '../ui-foundation/theme/ThemeContext';
import type { BlockEditor, BlockExtractor } from './types';

export interface ConfiguredMarkdownProps {
    children: string;
    className?: string;
    useDivForParagraphs?: boolean;
    /** Folder for relative images; defaults to the browsed folder. */
    documentFolder?: string;
    imageClient?: Pick<ReturnType<typeof useWorkerClient>, 'getDownloadUrl'>;
    showCopyHtml?: boolean;
    sourceLineAttributes?: boolean;
    blockEditors?: Record<string, BlockEditor>;
    blockExtractors?: Record<string, BlockExtractor>;
    /** Disable for non-page renders (e.g. canvas labels). */
    revealLinkTargets?: boolean;
    /** Return undefined to use the normal Dashboard link. */
    renderLink?: (props: React.ComponentPropsWithoutRef<'a'>) => React.ReactNode;
    resolveImage?: AsyncImageProps['resolveImage'];
}

type DiagramBlockProps = { code: string; theme: Theme; actions: React.ReactNode };

const renderMarkdownTable: NonNullable<Components['table']> = ({ node: _node, ...props }) => {
    const { [MARKDOWN_TABLE_SOURCE_ATTRIBUTE]: source, ...tableProps } = props as typeof props & {
        [MARKDOWN_TABLE_SOURCE_ATTRIBUTE]?: string;
    };
    return <MarkdownTable key={source} {...tableProps} />;
};

const MermaidBlock: React.FC<DiagramBlockProps> = ({ code, theme, actions }) => {
    const svgRef = useRef<string | null>(null);
    return (
        <BlockFrame variant="diagram" source={code} getSvg={() => svgRef.current} actions={actions}>
            <Mermaid theme={theme} onSvg={(svg) => { svgRef.current = svg; }}>{code}</Mermaid>
        </BlockFrame>
    );
};

const PlantUMLBlock: React.FC<DiagramBlockProps> = ({ code, theme, actions }) => {
    const imageUrlRef = useRef<string | null>(null);
    const getSvg = useCallback(async () => {
        if (!imageUrlRef.current) return null;
        const res = await fetch(imageUrlRef.current);
        return await res.text();
    }, []);
    return (
        <BlockFrame variant="diagram" source={code} getSvg={getSvg} actions={actions}>
            <PlantUML theme={theme} onUrl={(url) => { imageUrlRef.current = url; }}>{code}</PlantUML>
        </BlockFrame>
    );
};

const ArchDiaBlock: React.FC<DiagramBlockProps> = ({ code, theme, actions }) => {
    const wrapperRef = useRef<HTMLDivElement>(null);
    // Scoped to this wrapper; a document-wide lookup would copy the first diagram.
    const getSvg = useCallback(async () => {
        const svg = wrapperRef.current?.querySelector('.archdia-svg');
        if (!svg) return null;
        const { serializeSvgForExport } = await diagramRenderers().archdia();
        return serializeSvgForExport(svg);
    }, []);
    return (
        <BlockFrame variant="diagram" source={code} getSvg={getSvg} actions={actions} ref={wrapperRef}>
            <ArchDia theme={theme}>{code}</ArchDia>
        </BlockFrame>
    );
};

const HybridflowBlock: React.FC<DiagramBlockProps> = ({ code, theme, actions }) => {
    const wrapper = useRef<HTMLDivElement>(null);
    const getSvg = () => {
        const svg = wrapper.current?.querySelector('svg[data-hybridflow]');
        return svg ? new XMLSerializer().serializeToString(svg) : null;
    };
    return (
        <BlockFrame variant="diagram" source={code} getSvg={getSvg} actions={actions} ref={wrapper}>
            <Hybridflow theme={theme}>{code}</Hybridflow>
        </BlockFrame>
    );
};

export const ConfiguredMarkdown: React.FC<ConfiguredMarkdownProps> = ({
    children,
    className,
    useDivForParagraphs,
    documentFolder,
    showCopyHtml,
    sourceLineAttributes,
    blockEditors,
    blockExtractors,
    revealLinkTargets = true,
    renderLink,
    resolveImage, imageClient,
}) => {
    const theme = useContext(ThemeContext)?.theme ?? DEFAULT_KIAO_THEME;
    const routes = useAppRoutes();
    const worker = useWorkerClient();
    const { customLinkRenderers } = usePluginListContext();
    const { currentPath } = useFileBrowsingPersistenceContext();
    const contentRef = useRef<HTMLDivElement>(null);

    const isDark = themeMode(theme) === 'dark';

    // Crosshair only for store-document links. Memoized: a fresh function remounts every block.
    const linkAdornment = useMemo(() => (revealLinkTargets ? (href: string) => {
        const path = storePathOfHref(href);
        return path === null || matchAppRoute(routes, `/${path}`) ? null : <RevealInTreeButton path={path} />;
    } : undefined), [revealLinkTargets, routes]);

    const baseFolder = documentFolder ?? currentPath;

    const effectiveResolveImage = useMemo(() => {
        if (resolveImage) return resolveImage;
        if (imageClient || worker) {
            return (src: string) => resolveMarkdownImage(src, baseFolder, worker, imageClient);
        }
        return undefined;
    }, [resolveImage, imageClient, worker, baseFolder]);

    const rehypePlugins = useMemo(
        () => [rehypeSlug, rehypeRaw, rehypeKatex, rehypeStringify, ...(sourceLineAttributes ? [rehypeSourceLine] : [])],
        [sourceLineAttributes],
    );

    // Memoized: React keys blocks by component identity; rebuilding remounts every block.
    const components = useMemo<Components>(() => ({
        p: useDivForParagraphs ? 'div' : 'p',
        pre: renderTaskStatusPre,
        table: renderMarkdownTable,
        // Keep cell text in a React child node alongside any resize-control portal.
        th: ({ node: _node, children, ...props }) => <th {...props}><>{children}</></th>,
        td: ({ node: _node, children, ...props }) => <td {...props}><>{children}</></td>,
        img: (props) => <AsyncImage {...props} resolveImage={effectiveResolveImage} />,
        code: ({ className: codeClassName, children, node, ...props }: any) => {
            const language = /language-(\w+)/.exec(codeClassName || '')?.[1];
            if (!language) return <code {...props} className={codeClassName}>{children}</code>;
            const codeString = String(children).replace(/\n$/, '');
            // Offsets span the whole fence; they survive duplicates where line numbers do not.
            const start = node?.position?.start?.offset;
            const end = node?.position?.end?.offset;
            const block = start !== undefined && end !== undefined
                ? { language, code: codeString, range: { start, end } }
                : null;
            const editBlock = block ? blockEditors?.[block.language] : undefined;
            const extractBlock = block ? blockExtractors?.[block.language] : undefined;
            const actions = block && (editBlock || extractBlock) ? (
                <>
                    {editBlock && <EditBlockButton onClick={() => editBlock(block)} />}
                    {extractBlock && <ExtractBlockButton onClick={() => extractBlock(block)} />}
                </>
            ) : null;

            switch (language) {
                case 'mermaid':
                    return <MermaidBlock code={codeString} theme={theme} actions={actions} />;
                case 'plantuml':
                    return <PlantUMLBlock code={codeString} theme={theme} actions={actions} />;
                case 'archdia':
                    return <ArchDiaBlock code={codeString} theme={theme} actions={actions} />;
                case 'hybridflow':
                    return <HybridflowBlock code={codeString} theme={theme} actions={actions} />;
                case 'graph':
                    return (
                        <BlockFrame variant="diagram" source={codeString} actions={actions}>
                            <Graph theme={theme}>{codeString}</Graph>
                        </BlockFrame>
                    );
                case 'svg':
                    return (
                        <BlockFrame variant="diagram" source={codeString} actions={actions}>
                            <SvgRenderer>{codeString}</SvgRenderer>
                        </BlockFrame>
                    );
                default: {
                    const { ref: _ref, style: _style, ...rest } = props;
                    return (
                        <BlockFrame source={codeString} actions={actions}>
                            <SyntaxHighlighter
                                style={isDark ? vscDarkPlus as any : vsLight as any}
                                language={language}
                                PreTag="div"
                                {...rest}
                            >
                                {codeString}
                            </SyntaxHighlighter>
                        </BlockFrame>
                    );
                }
            }
        },
        a: ({ href, children, node, ...props }) => {
            const nodeHref = node?.properties?.href as string | undefined;
            const correctHref = nodeHref || href || '';
            const rendered = renderLink?.({ ...props, href: correctHref, children });
            if (rendered !== undefined) return rendered;

            const separatorIndex = correctHref.indexOf('::');
            if (separatorIndex !== -1) {
                const prefix = correctHref.substring(0, separatorIndex);
                const id = correctHref.substring(separatorIndex + 2);

                if (customLinkRenderers && customLinkRenderers[prefix]) {
                    const Renderer = customLinkRenderers[prefix];
                    return <Renderer id={id} title={String(children)} isLink={true} />;
                }
            }

            // Past the prefix:: branch so renderer-owned schemes are not resolved as paths.
            const resolvedHref = resolveInternalLink(correctHref);

            const anchor = (
                <a href={resolvedHref} {...props}>
                    {children}
                </a>
            );
            const adornment = linkAdornment?.(resolvedHref);
            return adornment ? <>{anchor}{adornment}</> : anchor;
        },
    }), [
        useDivForParagraphs, effectiveResolveImage, theme, isDark,
        blockEditors, blockExtractors, customLinkRenderers, linkAdornment, renderLink,
    ]);

    return (
        <ErrorBoundary>
            <div className={`configured-markdown-container ${className || ''}`}>
                {showCopyHtml && <CopyHtmlButton
                    containerRef={contentRef}
                    omitAttributes={[SOURCE_LINE_ATTRIBUTE]}
                    omitSelector={MARKDOWN_COLUMN_WIDTHS_SELECTOR}
                    className="copy-html-btn icon-only"
                    label="Copy HTML"
                    copiedLabel="Copied!"
                />}
                <div className="kiao-prose" ref={contentRef}>
                    <ReactMarkdown
                        // Identity transform: the default drops unknown schemes (`prefix::`, `data:`).
                        urlTransform={(url) => url}
                        components={components}
                        remarkPlugins={[
                            remarkFrontmatter, remarkGfm, remarkMath, remarkKiaoDiagramRestore, remarkKiaoDiagramHideCompanion,
                            remarkTaskStatus, remarkMarkdownTables,
                        ]}
                        rehypePlugins={rehypePlugins}
                    >
                        {children}
                    </ReactMarkdown>
                </div>
            </div>
        </ErrorBoundary>
    );
};
