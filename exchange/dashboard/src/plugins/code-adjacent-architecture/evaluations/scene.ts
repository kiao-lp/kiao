import type { DiagramScene } from '@kiao-dashboard-kit/archdia';
import type { Architecture, Pair } from './model';
import { inScope } from './model';

export const layers = {
    runtime: 'Runtime contracts', imports: 'Observed imports', allowed: 'Allowed imports',
    assembly: 'Plugin assembly', prerequisites: 'Build inputs', build: 'Build order',
};
export type Layer = keyof typeof layers;
type Link = Pair & { status?: string; occurrences?: number; rule?: string; id?: string; file?: string };

function links(model: Architecture, layer: Layer): Link[] {
    switch (layer) {
        case 'build': return model.build.map(b => ({ from: b.task, to: b.prerequisite }));
        case 'allowed': return (model.boundaries ?? []).filter(b => b.status === 'allowed');
        case 'imports': return model.relations;
        default: return model[layer];
    }
}

const severity = (status?: string) => status === 'forbidden' ? 3 :
    status === 'review' || status === 'unverified' ? 2 : status ? 1 : 0;

export function sceneFor(model: Architecture, layer: Layer, focus?: string) {
    const byId = new Map(model.elements.map(e => [e.id, e]));
    const matches = inScope(model, focus);
    const owner = (id: string) => layer === 'build' ? id.split(':')[0] : id;
    const display = (id: string) => {
        const parent = byId.get(id)?.parent;
        return !parent || layer === 'assembly' || focus === id || parent === focus || parent === byId.get(focus ?? '')?.parent
            ? id : parent;
    };
    const edges = new Map<string, Pair & { count: number; severity: number; labels: Set<string> }>();
    const ids = new Map<string, string>();
    const add = (id: string) => {
        if (!ids.has(id)) ids.set(id, 'node' + ids.size);
        return ids.get(id)!;
    };
    // Keep direct owners within the selected scope and group external endpoints by container.
    for (const link of links(model, layer)) {
        if (!matches({ from: owner(link.from), to: owner(link.to) })) continue;
        const from = display(link.from), to = display(link.to);
        if (from === to) continue;
        const key = JSON.stringify([from, to]);
        const edge = edges.get(key) ?? { from: add(from), to: add(to), count: 0, severity: 0, labels: new Set<string>() };
        edge.count += link.occurrences ?? 1;
        edge.severity = Math.max(edge.severity, severity(link.status));
        const label = link.id ?? link.rule ?? link.file;
        if (label) edge.labels.add([label, link.status].filter(Boolean).join(' · '));
        edges.set(key, edge);
    }
    const scene: DiagramScene = {
        components: [...ids].map(([name, alias]) => ({
            alias, name, stereotype: byId.get(name)?.kind, description: byId.get(name)?.description,
        })),
        containers: [],
        relations: [...edges.values()].map(edge => ({
            from: edge.from, to: edge.to, endArrow: 'arrow',
            color: 'var(--status-' + ['info', 'success', 'attention', 'danger'][edge.severity] + ')',
            weight: edge.severity === 3 ? 4 : 2,
            lineStyle: edge.severity === 2 ? 'dashed' : 'solid',
            label: edge.count > 1 ? String(edge.count) : undefined,
            description: [...edge.labels].join('\n\n') || undefined,
        })),
    };
    return { scene, ids };
}
