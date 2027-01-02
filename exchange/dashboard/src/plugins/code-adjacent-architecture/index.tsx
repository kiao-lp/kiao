import { AuditOutlined } from '@ant-design/icons';
import { DashboardPlugin, lazyComponent } from '@kiao-dashboard-core';
import { ArchitectureProvider } from './Architecture-ctx';
import { ARCHITECTURE_TAB_ID, documentation } from './constants';

const ArchitecturePanel = lazyComponent(() => import('./ArchitecturePanel'));

export const plugin = {
    id: 'code-adjacent-architecture',
    providers: [ArchitectureProvider],
    toolBars: [{
        id: ARCHITECTURE_TAB_ID,
        title: 'Architecture',
        icon: <AuditOutlined />,
        defaultBar: 'center',
        flush: true,
        documentation,
        render: () => <ArchitecturePanel />,
    }],
} satisfies DashboardPlugin;
