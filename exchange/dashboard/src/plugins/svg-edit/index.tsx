import React, { ReactNode } from 'react';
import { Spin } from 'antd';

import {
    CodeZoomControl,
    DashboardPlugin,
    extractName,
    FileDto,
    FileLabelCmp,
    LayoutContent,
    MainViewCmp,
    TopBanner,
    useFileBrowsingPersistenceContext,
    useFileCodeZoom,
    lazyComponent,
} from '@kiao-dashboard-core';

import './styles.css';
import iconImg from './icon.svg';

import { SvgStateProvider, useSvgStateContext } from './state';
import { SvgHotkeysProvider } from './hotkeys';
import { SvgViewport } from './components/SvgViewport';
import { NewShapeControl, SvgViewControl, SvgZoomControl } from './components/SvgControls';
import { SvgCreationPlugin } from './SvgCreationPlugin';

const SvgSourceView = lazyComponent(() => import('./components/SvgSourceView').then(m => ({ default: m.SvgSourceView })));


const extension = '.svg';


const SvgMainView: React.FC<{ fontScale: number }> = ({ fontScale }) => {
    const { loading, document, mode } = useSvgStateContext();

    if (loading) {
        return (
            <div className="svg-loading">
                <Spin />
            </div>
        );
    }

    if (!document) {
        return (
            <div className="svg-invalid">
                <div className="svg-invalid-message">
                    Not a valid SVG file — fix the source below, or open it in a code editor.
                </div>
                <div className="svg-invalid-source">
                    <SvgSourceView fontScale={fontScale} />
                </div>
            </div>
        );
    }

    return mode === 'canvas' ? <SvgViewport /> : <SvgSourceView fontScale={fontScale} />;
};

const mainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const { loading, document: svgDocument, mode } = useSvgStateContext();
    const codeZoom = useFileCodeZoom();
    const sourceVisible = mode === 'source' || (!loading && !svgDocument);

    React.useEffect(() => {
        if (currentFile) document.title = extractName(currentFile.path) || 'SVG image';
    }, [currentFile]);

    return (
        <>
            <LayoutContent additionalPanels={
                <>
                    <NewShapeControl />
                    <SvgViewControl />
                    {sourceVisible ? <CodeZoomControl {...codeZoom} /> : <SvgZoomControl />}
                </>
            }>
                <SvgMainView fontScale={codeZoom.zoom} />
            </LayoutContent>
            <TopBanner />
        </>
    );
};


const GlobalProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { currentFile } = useFileBrowsingPersistenceContext();

    if (!currentFile) {
        return <>{children}</>;
    }

    return (
        <SvgStateProvider svgId={currentFile.path}>
            <SvgHotkeysProvider>
                {children}
            </SvgHotkeysProvider>
        </SvgStateProvider>
    );
};


const fileLabelCmp: FileLabelCmp = ({ file }) => {
    const fileTitle = extractName(file.path);
    return <><img src={iconImg} className="file-label-icon" alt={fileTitle} />{fileTitle}</>;
};


const fileConfigFor = (file: FileDto) => file.path.toLowerCase().endsWith(extension) ? {
    fileLabelCmp,
    mainView,
    withGlobalProvider: (jsx: ReactNode) => <GlobalProvider>{jsx}</GlobalProvider>,
} : null;

export const plugin = {
    id: 'svg-edit',
    fileConfigFor,
    fileExtensions: [extension],
    CreationProvider: SvgCreationPlugin,
} satisfies DashboardPlugin;
