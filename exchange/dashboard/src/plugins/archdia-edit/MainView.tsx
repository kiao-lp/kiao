import React, { useCallback, useRef } from 'react';

import { themeMode } from 'kiao-style';
import {
    extractFileNameFn,
    MainViewCmp,
    LayoutContent,
    TopBanner,
    useFileBrowsingPersistenceContext,
    useFileCodeZoom,
    useFileViewState,
    useTheme
} from '@kiao-dashboard-core';

import './styles.css';

import type { ArchDiaViewState, ContentBox } from '@kiao-dashboard-kit/archdia';
import { ArchDiaEditor, serializeSvgForExport, downloadFile, ARCHDIA_CSS_VARS, getCombinedSource, fitToContent, normalizePositions } from '@kiao-dashboard-kit/archdia';
import { useArchDiaState } from './hooks/useArchDiaState';

const extension = ".arch.md";

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();

    React.useEffect(() => {
        if (currentFile) document.title = extractFileNameFn(extension)(currentFile);
    }, [currentFile]);

    const { archDiaFile, fileContent, scene, loading, error, updateSource, updateLayout, updatePositions, updateBends, updateDescriptionsRaw, resetLayout, applyPlantUmlLayout, applyTreemapLayout, updateRawContent } = useArchDiaState(currentFile?.path);

    const { theme } = useTheme();

    // View state is per diagram, not per app.
    const [viewState, setViewState] = useFileViewState<ArchDiaViewState>('archdia', {});
    const codeZoom = useFileCodeZoom();

    // Cropping uses the box position as well as its size.
    const contentBoxRef = useRef<ContentBox | null>(null);

    const handleSizeChange = useCallback((box: ContentBox) => {
        contentBoxRef.current = box;
    }, []);

    const handleFitToContent = useCallback(() => {
        if (!contentBoxRef.current || !archDiaFile || !updateLayout) return;
        const newFile = fitToContent(archDiaFile, contentBoxRef.current);
        updateLayout(newFile.layout);
    }, [archDiaFile, updateLayout]);

    const handleNormalizePositions = useCallback(() => {
        if (!archDiaFile || !scene || !updateLayout) return;
        const newFile = normalizePositions(archDiaFile, scene);
        if (newFile !== archDiaFile) {
            updateLayout(newFile.layout);
        }
    }, [archDiaFile, scene, updateLayout]);

    const handleExportSVG = useCallback(() => {
        const svgElement = document.querySelector('.archdia-svg');
        if (!svgElement) return;
        const svg = serializeSvgForExport(svgElement);
        const fileName = (currentFile ? extractFileNameFn(extension)(currentFile) : 'diagram') + '.svg';
        downloadFile(svg, fileName);
    }, [currentFile]);

    const handlePasteSource = useCallback((newSource: string) => {
        if (updateSource) updateSource(newSource);
    }, [updateSource]);

    const hostBridge = archDiaFile ? {
        [ARCHDIA_CSS_VARS.accentBg]: 'var(--accent-bg)',
        [ARCHDIA_CSS_VARS.text]: 'var(--text)',
        [ARCHDIA_CSS_VARS.border]: 'var(--border)',
        [ARCHDIA_CSS_VARS.muted]: 'var(--muted)',
        [ARCHDIA_CSS_VARS.link]: 'var(--link)',
    } as React.CSSProperties : undefined;

    return (
        <>
            <LayoutContent>
                {loading && <div className="archdia-loading">Loading diagram…</div>}
                {error && <div className="archdia-error">Error: {error}</div>}
                {archDiaFile && (
                    <ArchDiaEditor
                        archDiaFile={archDiaFile}
                        scene={scene}
                        fileContent={fileContent}
                        onFileContentChange={updateRawContent}
                        onPositionsChange={updatePositions}
                        onBendsChange={updateBends}
                        onDescriptionsRawChange={updateDescriptionsRaw}
                        source={getCombinedSource(archDiaFile)}
                        onPasteSource={handlePasteSource}
                        onPasteFileContent={updateRawContent}
                        onRefreshLayout={resetLayout}
                        onPlantUmlLayout={applyPlantUmlLayout}
                        onTreemapLayout={applyTreemapLayout}
                        onExportSVG={handleExportSVG}
                        onFitToContent={handleFitToContent}
                        onNormalizePositions={handleNormalizePositions}
                        diagramSize={archDiaFile.layout.size}
                        onDiagramSizeChange={(size) => updateLayout({ ...archDiaFile.layout, size })}
                        theme={themeMode(theme)}
                        initialViewState={viewState}
                        onViewStateChange={setViewState}
                        codeZoom={codeZoom}
                        onSizeChange={handleSizeChange}
                        style={hostBridge}
                    />
                )}
            </LayoutContent>
            <TopBanner />
        </>
    );
};

export default MainView;
