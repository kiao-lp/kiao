import React, { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CentralStackProvider, CentralStackView, useCentralStackControls } from '../documents/CentralStack-ctx';
import { useDocumentContentOptional } from '../documents/DocumentContent-ctx';
import { DocumentAreaProvider } from '../documents/DocumentArea-ctx';
import { useEmbeddedDocument } from '../documents/EmbeddedDocument-ctx';
import { DashboardLayout } from './DashboardLayout';
import '../documents/Documents.css';

interface LayoutContentProps {
    children: React.ReactNode;
    /** Controls belonging to the document tab. */
    additionalPanels?: React.ReactNode;
}

const EmbeddedDocumentControls: React.FC<{ fallback?: React.ReactNode }> = ({ fallback }) => {
    const controls = useCentralStackControls(undefined, fallback);
    return controls ? <div className="cms-tool-bar-controls">{controls}</div> : null;
};

const EmbeddedDocumentLayout: React.FC<LayoutContentProps> = ({ children, additionalPanels }) => {
    const [documentArea, setDocumentArea] = useState<HTMLDivElement | null>(null);

    return <DocumentAreaProvider element={documentArea}>
        <CentralStackProvider>
            <div className="cms-document-area" ref={setDocumentArea}>
                <EmbeddedDocumentControls fallback={additionalPanels} />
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
    register: (outlet: React.ReactNode) => () => void;
    children: React.ReactNode;
}> = ({ register, children }) => {
    const [target, setTarget] = useState<HTMLDivElement | null>(null);
    useLayoutEffect(() => register(<div style={{ display: 'contents' }} ref={setTarget} />), [register]);
    return target ? createPortal(children, target) : null;
};

export const LayoutContent: React.FC<LayoutContentProps> = ({ children, additionalPanels }) => {
    const embedded = useEmbeddedDocument();
    const registerControls = useDocumentContentOptional()?.registerControls;

    if (embedded) return <EmbeddedDocumentLayout additionalPanels={additionalPanels}>{children}</EmbeddedDocumentLayout>;
    if (!registerControls) return <DashboardLayout additionalPanels={additionalPanels}>{children}</DashboardLayout>;

    return <>
        {additionalPanels ? <DocumentControls register={registerControls}>{additionalPanels}</DocumentControls> : null}
        {children}
    </>;
};
