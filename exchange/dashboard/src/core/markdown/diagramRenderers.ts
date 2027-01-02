import type { FC } from 'react';
import type { kiaoCanvasTheme } from 'kiao-style/canvas';
import type { Theme } from '../ui-foundation/theme/ThemeContext';

export interface DiagramProps {
    children: string;
    theme?: Theme;
}

interface DiagramRenderer {
    default: FC<Required<DiagramProps>>;
    renderSvg(code: string, palette: ReturnType<typeof kiaoCanvasTheme>): Promise<string>;
}

interface DiagramLoaders {
    archdia(): Promise<DiagramRenderer & { serializeSvgForExport(svg: Element): string }>;
    hybridflow(): Promise<{
        default: FC<Required<DiagramProps>>;
        renderSvg(code: string, theme: Theme): Promise<string>;
    }>;
    graph(): Promise<DiagramRenderer>;
}

// Preview and static export share the same renderers, even outside a React tree.
let loaders: DiagramLoaders;

export function configureDiagramRenderers(value: DiagramLoaders) {
    loaders = value;
}

export function diagramRenderers(): DiagramLoaders {
    if (!loaders) throw new Error('Markdown diagram renderers have not been configured');
    return loaders;
}
