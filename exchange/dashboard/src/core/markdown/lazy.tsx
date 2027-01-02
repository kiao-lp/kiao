import { useContext, type FC } from 'react';
import { DEFAULT_KIAO_THEME } from 'kiao-style';
import { lazyComponent } from '../ui-foundation/react/lazyComponent';
import { ThemeContext } from '../ui-foundation/theme/ThemeContext';
import { diagramRenderers, type DiagramProps } from './diagramRenderers';

function lazyDiagram(language: 'archdia' | 'graph' | 'hybridflow'): FC<DiagramProps> {
    const Viewer = lazyComponent(() => diagramRenderers()[language]());
    return function Diagram({ children, theme }) {
        const appTheme = useContext(ThemeContext)?.theme;
        return <Viewer theme={theme ?? appTheme ?? DEFAULT_KIAO_THEME}>{children}</Viewer>;
    };
}

export const Mermaid = lazyComponent(() => import('./components/Mermaid').then(m => ({ default: m.Mermaid })));
export const PlantUML = lazyComponent(() => import('./components/PlantUML').then(m => ({ default: m.PlantUML })));
export const ArchDia = lazyDiagram('archdia');
export const Hybridflow = lazyDiagram('hybridflow');
export const Graph = lazyDiagram('graph');
export { SvgRenderer } from '../ui-foundation/media/LazySvgRenderer';

export const printMarkdownToPdf: typeof import('./printMarkdownToPdf').printMarkdownToPdf = async (...args) =>
    (await import('./printMarkdownToPdf')).printMarkdownToPdf(...args);

export const exportMarkdownToDocx: typeof import('./exportMarkdownToDocx').exportMarkdownToDocx = async (...args) =>
    (await import('./exportMarkdownToDocx')).exportMarkdownToDocx(...args);

export const generateStaticMarkdown: typeof import('./static/generateStaticMarkdown').generateStaticMarkdown = async (...args) =>
    (await import('./static/generateStaticMarkdown')).generateStaticMarkdown(...args);

export const generateKiaoDiagramMarkdown: typeof import('./static/generateKiaoDiagramMarkdown').generateKiaoDiagramMarkdown = async (...args) =>
    (await import('./static/generateKiaoDiagramMarkdown')).generateKiaoDiagramMarkdown(...args);
