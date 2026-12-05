import type { FlowNodeRoute } from './service/types';

export const readRoutes = (raw: unknown, linked: string[]): FlowNodeRoute[] | undefined => {
    if (!Array.isArray(raw)) return undefined;
    const routes: FlowNodeRoute[] = raw.filter(route => route && typeof route.condition === 'string'
        && typeof route.flowNode === 'string' && linked.includes(route.flowNode))
        .map(({ condition, flowNode }) => ({ condition, flowNode }));
    return routes.length ? routes : undefined;
};
