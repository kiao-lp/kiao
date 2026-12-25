import React, { useEffect, useState } from 'react';
import {
    parseArchDiaFile,
    getCombinedSource,
    plantumlExtractor,
    ArchDiaSvgRenderer,
    ArchDiaFile,
    DiagramScene,
    DisplayOptions,
    ArchDiaStyle,
    ARCHDIA_CSS_VARS,
} from '@kiao-dashboard-kit/archdia';
import { themeMode } from 'kiao-style';
import type { ArchDiaProps } from '@kiao-dashboard-core';

export { renderArchDiaToSvgString as renderSvg, serializeSvgForExport } from '@kiao-dashboard-kit/archdia';

const DISPLAY_OPTIONS: DisplayOptions = { showMethods: true, showProperties: true, showTypes: true };

/** Drawing only; editing lives in the archdia editor (see `blockEditors`). */
export default function ArchDia({ children, theme }: Required<ArchDiaProps>) {
    const [state, setState] = useState<{ archDiaFile: ArchDiaFile, scene: DiagramScene } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const text = children;
        const emptyScene = { components: [], containers: [], relations: [] };

        parseArchDiaFile(text, emptyScene)
            .then(preliminary => {
                const combinedSource = getCombinedSource(preliminary);
                const scene = {
                    components: plantumlExtractor.extractComponents(combinedSource),
                    containers: plantumlExtractor.extractContainers(combinedSource),
                    relations: plantumlExtractor.extractRelations(combinedSource),
                };
                return parseArchDiaFile(text, scene).then(file => ({ file, scene }));
            })
            .then(({ file, scene }) => {
                setState({ archDiaFile: file, scene });
                setError(null);
            })
            .catch(err => {
                setError(err.message || 'Failed to render ArchDia diagram');
            });
    }, [children]);

    const mode = themeMode(theme);

    if (error) {
        return <div className="archdia-error" style={{ color: 'red' }}>Error: {error}</div>;
    }

    if (!state) {
        return <div>Loading ArchDia...</div>;
    }

    const hostBridge = {
        [ARCHDIA_CSS_VARS.accentBg]: 'var(--accent-bg)',
        [ARCHDIA_CSS_VARS.text]: 'var(--text)',
        [ARCHDIA_CSS_VARS.border]: 'var(--border)',
        [ARCHDIA_CSS_VARS.muted]: 'var(--muted)',
        [ARCHDIA_CSS_VARS.link]: 'var(--link)',
    } as React.CSSProperties;

    return (
        <div className={`archdia-viewer-container ${mode === 'light' ? 'archdia-theme-light' : ''}`}>
            <ArchDiaStyle />
            <div className="archdia-viewer-artboard" style={hostBridge}>
                <ArchDiaSvgRenderer
                    layout={state.archDiaFile.layout}
                    descriptionsRaw={state.archDiaFile.descriptionsRaw}
                    scene={state.scene}
                    displayOptions={DISPLAY_OPTIONS}
                    theme={mode}
                />
            </div>
        </div>
    );
}
