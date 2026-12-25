import React, { createContext, useContext } from 'react';
import type { ManualTopic } from '../../user-manual/manualNavigation';

export const DOCUMENT_TAB_ID = 'document';

export interface DocumentTabControls {
    additionalPanels?: React.ReactNode;
    documentation?: readonly ManualTopic[];
}

interface DocumentContentValue extends DocumentTabControls {
    content: React.ReactNode;
    /** Registers the active view's controls and documentation in the Document tab strip. */
    registerControls?: (controls: DocumentTabControls) => () => void;
    /** Document panel element used to contain its dialogs. */
    areaRef: (element: HTMLDivElement | null) => void;
}

const DocumentContentContext = createContext<DocumentContentValue | null>(null);

export const useDocumentContentOptional = () => useContext(DocumentContentContext);

export const useDocumentContent = (): DocumentContentValue => {
    const context = useDocumentContentOptional();
    if (!context) throw new Error('DocumentPanel must be drawn by the layout that provides its content');
    return context;
};

export const DocumentContentProvider: React.FC<{
    value: DocumentContentValue;
    children?: React.ReactNode;
}> = ({ value, children }) => (
    <DocumentContentContext.Provider value={value}>{children}</DocumentContentContext.Provider>
);
