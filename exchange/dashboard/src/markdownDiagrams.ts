import { configureDiagramRenderers } from './core/markdown/diagramRenderers';

configureDiagramRenderers({
    archdia: () => import('./kit/markdown/ArchDia'),
    hybridflow: () => import('./kit/markdown/Hybridflow'),
    graph: () => import('./kit/markdown/Graph'),
});
