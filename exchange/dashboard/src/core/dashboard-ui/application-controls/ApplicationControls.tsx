import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { Flex, type MenuProps } from 'antd';
import { CompanionSwitch } from './CompanionSwitch';
import { ToolsDropdown } from './ToolsDropdown';
import { BarToggle, SecondCentralAreaToggle } from './BarToggle';
import { FileSearchDialog } from '../../files/browser/FileSearchDialog';
import { useFileBrowsingPersistenceContext } from '../../files/core/FileBrowsingPersistence-ctx';
import { useZoomTargetOptional, SelectedElementZoom } from '../../ui-foundation/zoom';
import { useEmbeddedDocument } from '../documents/EmbeddedDocument-ctx';

export type TopBannerProps = {
    /** Extra items to prepend to the Tools dropdown menu, contributed by the active plugin. */
    additionalToolsItems?: MenuProps['items'];
};

const layoutControls = (
    <Flex align="center" gap={2} role="group" aria-label="Layout visibility" data-application-controls>
        <BarToggle bar="left" />
        <SecondCentralAreaToggle />
        <BarToggle bar="right" />
    </Flex>
);

type ToolsItems = TopBannerProps['additionalToolsItems'];
interface ApplicationControls {
    leadingControls: React.ReactNode;
    centralControls: React.ReactNode;
    trailingControls: React.ReactNode;
    setToolsItems: React.Dispatch<React.SetStateAction<ToolsItems>>;
}

const ApplicationControlsContext = createContext<ApplicationControls | null>(null);
export const useApplicationControls = () => useContext(ApplicationControlsContext);

export const ApplicationControlsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [toolsItems, setToolsItems] = useState<ToolsItems>();
    const [searchOpen, setSearchOpen] = useState(false);
    const openSearch = useCallback(() => setSearchOpen(true), []);
    const closeSearch = useCallback(() => setSearchOpen(false), []);
    const { currentFile } = useFileBrowsingPersistenceContext();
    const hasCompanions = !!currentFile?.companions?.length;
    const hasZoomTarget = !!useZoomTargetOptional()?.element;
    const controls = useMemo<ApplicationControls>(() => ({
        leadingControls: <ToolsDropdown extraItems={toolsItems} onSearch={openSearch} />,
        centralControls: (hasZoomTarget || hasCompanions) && <>
            {hasZoomTarget && <SelectedElementZoom />}
            {hasCompanions && <CompanionSwitch />}
        </>,
        trailingControls: layoutControls,
        setToolsItems,
    }), [toolsItems, openSearch, hasZoomTarget, hasCompanions]);

    return <ApplicationControlsContext.Provider value={controls}>
        {children}
        <FileSearchDialog open={searchOpen} onOpen={openSearch} onClose={closeSearch} />
    </ApplicationControlsContext.Provider>;
};

/** Registers the active document plugin's contributions to Tools. */
export const TopBanner: React.FC<TopBannerProps> = ({ additionalToolsItems }) => {
    const embedded = useEmbeddedDocument();
    const setItems = useApplicationControls()?.setToolsItems;

    useLayoutEffect(() => {
        if (embedded || !setItems || !additionalToolsItems?.length) return;
        setItems(additionalToolsItems);
        return () => setItems(current => current === additionalToolsItems ? undefined : current);
    }, [embedded, setItems, additionalToolsItems]);

    return null;
};
