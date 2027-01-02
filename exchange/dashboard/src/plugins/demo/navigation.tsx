import { useCallback, useEffect, useRef } from 'react';
import { CloseOutlined, ExportOutlined, GlobalOutlined } from '@ant-design/icons';
import {
    CENTER_2_BAR_ID, CENTER_BAR_ID, CentralPanelControls, IconButton, SECONDARY_DOCUMENT_TAB_ID,
    internalPathOf, matchAppRoute, message, resolveInternalLink,
    useAppRoutes, useNavigation, useSecondaryDocument, useToolBars, useWorkerClient,
} from '@kiao-dashboard-core';
import { storePathOf } from 'kiao-worker/utils';
import type { DemoDestinations } from './script';
import styles from './Demo.module.css';

const areas = [1, 2] as const;
const barsByArea = { 1: CENTER_BAR_ID, 2: CENTER_2_BAR_ID };

function DemoWebPage({ href, dashboard, close }: { href: string; dashboard: boolean; close: () => void }) {
    const host = new URL(href, window.location.href).host;
    return <>
        <CentralPanelControls caption={host}>
            <IconButton label="Open page in a new tab" tooltip icon={<ExportOutlined />}
                onClick={() => window.open(href, '_blank', 'noopener,noreferrer')} />
            <IconButton label="Close page" tooltip icon={<CloseOutlined />} onClick={close} />
        </CentralPanelControls>
        <iframe className={styles.webPage} title={host} src={href} referrerPolicy="no-referrer"
            sandbox={dashboard ? 'allow-scripts allow-forms allow-same-origin' : 'allow-scripts allow-forms'} />
    </>;
}

export function useDemoNavigation() {
    const bars = useToolBars();
    const { open } = useNavigation();
    const { open: openSecondary } = useSecondaryDocument();
    const routes = useAppRoutes();
    const client = useWorkerClient();
    const frameTabs = useRef(new Set<string>());
    const requests = useRef({ 1: 0, 2: 0 });
    const { unregisterTab } = bars;

    useEffect(() => () => {
        for (const id of frameTabs.current) unregisterTab(id);
        frameTabs.current.clear();
    }, [unregisterTab]);

    return useCallback((destinations: DemoDestinations, signal: AbortSignal) => {
        let usedRouter = false;
        for (const area of areas) {
            const target = destinations[area];
            if (!target) continue;
            const bar = barsByArea[area];
            const otherBar = barsByArea[area === 1 ? 2 : 1];
            const frameId = `demo-page-${area}`;
            const request = ++requests.current[area];
            const isCurrent = () => !signal.aborted && requests.current[area] === request;
            const href = resolveInternalLink(target);
            const path = internalPathOf(href);
            const closeFrame = () => {
                if (frameTabs.current.delete(frameId)) unregisterTab(frameId);
            };
            const showFrame = (dashboard = false) => {
                frameTabs.current.add(frameId);
                bars.registerTab({
                    id: frameId, title: 'Web page', icon: <GlobalOutlined />, defaultBar: bar, flush: true,
                    onHide: closeFrame,
                    render: () => <DemoWebPage key={request} href={href} dashboard={dashboard} close={closeFrame} />,
                });
                bars.showTab(frameId, bar);
            };
            const showError = () => message.warning(`Could not open ${target}. Check the URL in the demo script.`);

            if (path === null) {
                showFrame();
                continue;
            }

            const pathname = path.split(/[?#]/, 1)[0];
            let decoded: string;
            try {
                decoded = decodeURIComponent(pathname);
            } catch {
                showError();
                continue;
            }
            const route = matchAppRoute(routes, decoded)?.route;
            const panel = route?.panel;
            // Dashboard has one router. Keep the other destination visible when both URLs need it.
            if (panel && !usedRouter && bars.activeIn(otherBar) !== panel) {
                bars.showTab(panel, bar);
                closeFrame();
                open(path);
                usedRouter = true;
            } else if (!route && area === 1) {
                closeFrame();
                open(path);
                usedRouter = true;
            } else if (!route && path === pathname) {
                void client.getFileMetadata(storePathOf(decoded)).then(file => {
                    if (!isCurrent()) return;
                    if (file.isDirectory) showFrame();
                    else {
                        closeFrame();
                        openSecondary(file);
                        bars.showTab(SECONDARY_DOCUMENT_TAB_ID, bar);
                    }
                }).catch(() => { if (isCurrent()) showError(); });
            } else {
                showFrame(!!route);
            }
        }
    }, [bars, client, open, openSecondary, routes, unregisterTab]);
}
