import React, { useCallback, useMemo, useState } from 'react';
import { Layout } from 'antd';
import { CentralStackProvider } from '../documents/CentralStack-ctx';
import { DocumentAreaProvider } from '../documents/DocumentArea-ctx';
import { DocumentContentProvider } from '../documents/DocumentContent-ctx';
import { documentTab } from '../documents/DocumentPanel';
import { ToolBarColumns } from '../toolbars/ToolBar-cmp';
import { ToolBarTabRegistration } from '../toolbars/ToolBars-ctx';
import { ToolsMenuStackTarget } from '../top-banner/ToolsMenu-ctx';

/** Owns the bars and panel stacks across changes to the document view. */
export const DashboardLayout: React.FC<{
    children: React.ReactNode;
    additionalPanels?: React.ReactNode;
}> = ({ children, additionalPanels }) => {
    const [documentArea, setDocumentArea] = useState<HTMLDivElement | null>(null);
    const [documentControls, setDocumentControls] = useState<React.ReactNode>();
    const registerControls = useCallback((outlet: React.ReactNode) => {
        setDocumentControls(outlet);
        return () => setDocumentControls(current => current === outlet ? undefined : current);
    }, []);
    const content = useMemo(() => ({
        content: children,
        additionalPanels: documentControls ?? additionalPanels,
        areaRef: setDocumentArea,
        registerControls,
    }), [children, documentControls, additionalPanels, registerControls]);

    return <DocumentAreaProvider element={documentArea}>
        <CentralStackProvider>
            <ToolsMenuStackTarget />
            <DocumentContentProvider value={content}>
                <ToolBarTabRegistration tab={documentTab} />
                <Layout.Content style={{ flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden' }} className="main-area">
                    <ToolBarColumns />
                </Layout.Content>
            </DocumentContentProvider>
        </CentralStackProvider>
    </DocumentAreaProvider>;
};
