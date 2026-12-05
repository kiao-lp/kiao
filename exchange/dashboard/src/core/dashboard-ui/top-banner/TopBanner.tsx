import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { Layout, Flex, type MenuProps } from 'antd';
import { LanguageSwitch } from './LanguageSwitch';
import { CompanionSwitch } from './CompanionSwitch';
import { ToolsDropdown } from './ToolsDropdown';
import { BarToggle, SecondCentralAreaToggle } from './BarToggle';
import { FileSearchInput } from '../../files/browser/FileSearchInput';
import { useFileSearchContext } from '../../files/core/FileSearch-ctx';
import { ZoomSlider } from '../../ui-foundation/zoom';
import { useEmbeddedDocument } from '../documents/EmbeddedDocument-ctx';
import './TopBanner.css';

const { Footer } = Layout;

export type TopBannerProps = {
    /** Extra items to prepend to the Tools dropdown menu, contributed by the active plugin. */
    additionalToolsItems?: MenuProps['items'];
};

const TopBannerView: React.FC<TopBannerProps> = ({ additionalToolsItems }) => {
    const { search, clearSearch, searchError, searchResults } = useFileSearchContext();

    return (
        <Footer className="cms-top-banner" data-zoom-controls>
            <ToolsDropdown extraItems={additionalToolsItems} />
            <div className="cms-top-banner-search">
                <FileSearchInput
                    onSearch={search}
                    onClear={clearSearch}
                    error={searchError}
                    showingResults={searchResults !== null}
                />
            </div>

            <Flex className="cms-top-banner-controls" align="center" justify="end" wrap="wrap" gap="small">
                <ZoomSlider />
                <CompanionSwitch />
                <LanguageSwitch />
                <Flex align="center" gap={2} role="group" aria-label="Layout visibility">
                    <BarToggle bar="left" />
                    <SecondCentralAreaToggle />
                    <BarToggle bar="right" />
                </Flex>
            </Flex>
        </Footer>
    );
};

type BannerItems = TopBannerProps['additionalToolsItems'];
const TopBannerItemsContext = createContext<React.Dispatch<React.SetStateAction<BannerItems>> | null>(null);

export const TopBannerHost: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [items, setItems] = useState<BannerItems>();
    return <TopBannerItemsContext.Provider value={setItems}>
        {children}
        <TopBannerView additionalToolsItems={items} />
    </TopBannerItemsContext.Provider>;
};

export const TopBanner: React.FC<TopBannerProps> = ({ additionalToolsItems }) => {
    const embedded = useEmbeddedDocument();
    const setItems = useContext(TopBannerItemsContext);

    useLayoutEffect(() => {
        if (embedded || !setItems || !additionalToolsItems?.length) return;
        setItems(additionalToolsItems);
        return () => setItems(current => current === additionalToolsItems ? undefined : current);
    }, [embedded, setItems, additionalToolsItems]);

    return embedded || setItems ? null : <TopBannerView additionalToolsItems={additionalToolsItems} />;
};

