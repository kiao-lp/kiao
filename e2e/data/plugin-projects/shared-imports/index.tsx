import { useActionState } from 'react';
import { useAppRoute, type DashboardPlugin } from '@kiao-dashboard-core';

function SharedImports() {
    const route = useAppRoute();
    const [id, generateId] = useActionState(async () => {
        const { newDocId } = await import('@kiao-dashboard-kit/doc-id');
        return newDocId();
    }, '');
    return <form action={generateId}>
        <button type="submit">Generate ID for {route?.rest}</button>
        <output>{id}</output>
    </form>;
}

export const plugin = {
    id: 'shared-imports',
    appRoutes: [{ prefix: '/shared-imports', render: () => <SharedImports /> }],
} satisfies DashboardPlugin;
