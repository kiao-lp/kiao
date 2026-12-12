import React, { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CentralStackProvider, CentralStackView, useCentralStackControls } from '../documents/CentralStack-ctx';
import { useDocumentContentOptional, type DocumentTabControls } from '../documents/DocumentContent-ctx';
import { DocumentAreaProvider } from '../documents/DocumentArea-ctx';
import { useEmbeddedDocument } from '../documents/EmbeddedDocument-ctx';
import { ToolBarControls } from '../toolbars/ToolBar-cmp';
import { DashboardLayout } from './DashboardLayout';
import '../documents/Documents.css';

interface LayoutContentProps extends DocumentTabControls {
    children: React.ReactNode;
}

const EmbeddedDocumentControls: React.FC<DocumentTabControls> = ({ additionalPanels, documentation }) => {
    const strip = useCentralStackControls(undefined, additionalPanels, documentation);
    return strip.controls || strip.documentation?.length ? <ToolBarControls {...strip} /> : null;
};

const EmbeddedDocumentLayout: React.FC<LayoutContentProps> = ({ children, ...controls }) => {
    const [documentArea, setDocumentArea] = useState<HTMLDivElement | null>(null);

    return <DocumentAreaProvider element={documentArea}>
        <CentralStackProvider>
            <div className="cms-document-area" ref={setDocumentArea}>
                <EmbeddedDocumentControls {...controls} />
                <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
                    {children}
                </div>
                <CentralStackView />
            </div>
        </CentralStackProvider>
    </DocumentAreaProvider>;
};

/** Keep controls under the same providers as the document, even in the tab strip. */
const DocumentControls: React.FC<{
    register: (controls: DocumentTabControls) => () => void;
    documentation?: DocumentTabControls['documentation'];
    children: React.ReactNode;
}> = ({ register, documentation, children }) => {
    const [target, setTarget] = useState<HTMLDivElement | null>(null);
    const hasActions = !!children;
    useLayoutEffect(() => register({
        additionalPanels: hasActions ? <div style={{ display: 'contents' }} ref={setTarget} /> : undefined,
        documentation,
    }), [register, hasActions, documentation]);
    return hasActions && target ? createPortal(children, target) : null;
};

export const LayoutContent: React.FC<LayoutContentProps> = ({ children, ...controls }) => {
    const embedded = useEmbeddedDocument();
    const registerControls = useDocumentContentOptional()?.registerControls;

    if (embedded) return <EmbeddedDocumentLayout {...controls}>{children}</EmbeddedDocumentLayout>;
    if (!registerControls) return <DashboardLayout {...controls}>{children}</DashboardLayout>;

    const { additionalPanels, documentation } = controls;
    return <>
        {(additionalPanels || documentation?.length) ? (
            <DocumentControls register={registerControls} documentation={documentation}>{additionalPanels}</DocumentControls>
        ) : null}
        {children}
    </>;
};
