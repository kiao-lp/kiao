import React, { useCallback, useMemo, useState } from 'react';
import { Layout } from 'antd';
import { CentralStackProvider } from '../documents/CentralStack-ctx';
import { DocumentAreaProvider } from '../documents/DocumentArea-ctx';
import { DocumentContentProvider, type DocumentTabControls } from '../documents/DocumentContent-ctx';
import { documentTab } from '../documents/DocumentPanel';
import { ToolBarColumns } from '../toolbars/ToolBar-cmp';
import { ToolBarTabRegistration } from '../toolbars/ToolBars-ctx';
import { useApplicationControls } from '../application-controls/ApplicationControls';
import { ToolsMenuStackTarget } from '../application-controls/ToolsMenu-ctx';

/** Owns the bars and panel stacks across changes to the document view. */
export const DashboardLayout: React.FC<DocumentTabControls & {
    children: React.ReactNode;
}> = ({ children, additionalPanels, documentation }) => {
    const controls = useApplicationControls();
    const [documentArea, setDocumentArea] = useState<HTMLDivElement | null>(null);
    const [documentControls, setDocumentControls] = useState<DocumentTabControls>();
    const registerControls = useCallback((controls: DocumentTabControls) => {
        setDocumentControls(controls);
        return () => setDocumentControls(current => current === controls ? undefined : current);
    }, []);
    const content = useMemo(() => ({
        content: children,
        ...(documentControls ?? { additionalPanels, documentation }),
        areaRef: setDocumentArea,
        registerControls,
    }), [children, documentControls, additionalPanels, documentation, registerControls]);

    return <DocumentAreaProvider element={documentArea}>
        <CentralStackProvider>
            <ToolsMenuStackTarget />
            <DocumentContentProvider value={content}>
                <ToolBarTabRegistration tab={documentTab} />
                <Layout.Content style={{ flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden' }} className="main-area">
                    <ToolBarColumns
                        leadingControls={controls?.leadingControls}
                        centralControls={controls?.centralControls}
                        trailingControls={controls?.trailingControls}
                    />
                </Layout.Content>
            </DocumentContentProvider>
        </CentralStackProvider>
    </DocumentAreaProvider>;
};
