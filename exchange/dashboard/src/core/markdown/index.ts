export { ConfiguredMarkdown, type ConfiguredMarkdownProps } from './ConfiguredMarkdown';
export {
    Mermaid, PlantUML, ArchDia, Graph, SvgRenderer,
    printMarkdownToPdf, exportMarkdownToDocx, generateStaticMarkdown, generateKiaoDiagramMarkdown,
} from './lazy';
export type { EditableBlock, BlockEditor, BlockExtractor, LinkRenderer } from './types';
export { ErrorBoundary } from '../ui-foundation/feedback/ErrorBoundary';
export type { MermaidProps } from './components/Mermaid';
export type { PlantUMLProps } from './components/PlantUML';
export type { DiagramProps as ArchDiaProps, DiagramProps as GraphProps } from './diagramRenderers';
export type { SvgRendererProps } from '../ui-foundation/media/SvgRenderer';
export type { MarkdownDocxOptions } from './exportMarkdownToDocx';
export { resolveMarkdownImage, storePathOfImage } from './imageSource';
export type { PdfExportOptions, PrintPdfOptions } from './printMarkdownToPdf';
export { DEFAULT_PDF_THEME, PDF_THEMES_PATH, loadPdfThemes } from './pdfThemes';
export type { PdfTheme } from './pdfThemes';
export { NEUTRAL_WORD_THEME, resolveWordTheme, wordColor } from './wordThemes';
export type { ResolvedWordTheme } from './wordThemes';
export { SOURCE_LINE_ATTRIBUTE } from './lib/rehypeSourceLine';
export {
    DIAGRAM_LANGUAGES,
    findDiagramBlocks,
    replaceBlocks,
} from './static/fences';
export { withIntrinsicSize } from './static/intrinsicSize';
export type {
    StaticMarkdownResult,
    StaticDiagramAsset,
    StaticDiagramFailure,
    GenerateStaticMarkdownOptions,
    DiagramBlock,
    DiagramLanguage,
} from './static/generateStaticMarkdown';
export {
    findKiaoDiagramTargets,
    replaceKiaoTargets,
    formatKiaoDiagramBlock,
    KIAO_DIAGRAM_LABELS,
    escapeKiaoDiagramCode,
    unescapeKiaoDiagramCode,
    isKiaoDiagramRange,
} from './static/kiaoDiagram';
export { diagramAssetTarget, type DiagramAssetTarget } from './static/diagramAssetTarget';
export type {
    KiaoDiagramResult,
    KiaoDiagramAsset,
    KiaoDiagramFailure,
    GenerateKiaoDiagramOptions,
    KiaoDiagramTarget,
} from './static/generateKiaoDiagramMarkdown';
