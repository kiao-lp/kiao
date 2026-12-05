import React, { createContext, useContext } from 'react';

export const DOCUMENT_TAB_ID = 'document';

interface DocumentContentValue {
    content: React.ReactNode;
    additionalPanels?: React.ReactNode;
    /** Places the active view's control outlet in the Document tab strip. */
    registerControls?: (outlet: React.ReactNode) => () => void;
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
