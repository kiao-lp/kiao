import { configureDiagramRenderers } from './core/markdown/diagramRenderers';

configureDiagramRenderers({
    archdia: () => import('./kit/markdown/ArchDia'),
    graph: () => import('./kit/markdown/Graph'),
});
