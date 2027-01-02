import { useEffect, useState } from 'react';
import {
    CodeZoomControl,
    extractFileNameFn,
    IconButton,
    IconRadioGroup,
    MainViewCmp,
    LayoutContent,
    TopBanner,
    useDocumentFileSync,
    useFileBrowsingPersistenceContext,
    useFileCodeZoom,
    useFileViewState
} from '@kiao-dashboard-core';

import { CROPT_EXTENSION, CriteriaOptionsMatrix, downloadSvgString, generateCriteriaOptionsSvg } from './cropt';
import type { CriteriaOptionsData, RequirementLevel, RequirementLevels } from './cropt';
import './cropt-view.css';

import { CodeMirrorJsonEditor } from '@kiao-dashboard-kit/code-editor';

import { Spin } from 'antd';
import { TableOutlined, CodeOutlined, ExportOutlined } from '@ant-design/icons';

type Mode = 'view' | 'edit';

const documentation = [{ label: 'Compare options and understand scores', page: 'dcms/criteria-options-matrix.md' }];
const defaultLevels: RequirementLevels = {};

// Only the JSON source is edited.
const CROPT_CODEC = {
    parse: (text: string): CriteriaOptionsData => {
        const data = JSON.parse(text) as CriteriaOptionsData;
        if (!Array.isArray(data?.criteria) || !Array.isArray(data.options)) {
            throw new Error('A criteria × options matrix needs criteria and options arrays');
        }
        if (data.options.some(option => !option?.assessments || typeof option.assessments !== 'object'
            || Array.isArray(option.assessments))) {
            throw new Error('Each option needs an assessments map');
        }
        const profile = data.requirements;
        if (profile !== undefined && (typeof profile?.label !== 'string' || !profile.levels
            || typeof profile.levels !== 'object' || Array.isArray(profile.levels))) {
            throw new Error('Requirements must be a single profile with a label and levels');
        }
        return data;
    },
    serialize: (data: CriteriaOptionsData) => JSON.stringify(data, null, 2),
};

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();

    const { doc: parsedData, text: rawContent, loading, onTextChange } =
        useDocumentFileSync(currentFile?.path, CROPT_CODEC);
    const [draft, setDraft] = useState<{ source: CriteriaOptionsData; levels: RequirementLevels }>();
    const levels = draft && draft.source === parsedData
        ? draft.levels
        : parsedData?.requirements?.levels ?? defaultLevels;
    const setRequirement = (criterionId: string, level: RequirementLevel) => {
        if (parsedData) setDraft({ source: parsedData, levels: { ...levels, [criterionId]: level } });
    };

    // Table or JSON source, remembered per matrix.
    const [view, setView] = useFileViewState('cropt', { mode: 'view' as Mode });
    const codeZoom = useFileCodeZoom();
    const mode = view.mode;
    const setMode = (m: Mode) => setView({ mode: m });

    useEffect(() => {
        if (currentFile) document.title = extractFileNameFn(CROPT_EXTENSION)(currentFile);
    }, [currentFile]);

    const controls = <>
        <IconRadioGroup<Mode>
            label="Criteria × Options Matrix view"
            value={mode}
            onChange={setMode}
            options={[
                { value: 'view', icon: <TableOutlined />, label: 'Criteria × Options Matrix' },
                { value: 'edit', icon: <CodeOutlined />, label: 'JSON source' },
            ]}
        />
        <IconButton
            label="Export SVG"
            tooltip
            icon={<ExportOutlined aria-hidden="true" />}
            disabled={loading || !parsedData}
            onClick={() => {
                if (parsedData) downloadSvgString(generateCriteriaOptionsSvg(parsedData.criteria, parsedData.options, levels));
            }}
        />
        {mode === 'edit' && <CodeZoomControl {...codeZoom} />}
    </>;

    return (
        <>
            <LayoutContent additionalPanels={controls} documentation={documentation}>
                {loading
                    ? <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}><Spin /></div>
                    : mode === 'edit'
                        ? <CodeMirrorJsonEditor value={rawContent} onChange={onTextChange} fontScale={codeZoom.zoom} />
                        : parsedData
                            ? <CriteriaOptionsMatrix {...parsedData} levels={levels} onRequirementChange={setRequirement} />
                            : <div className="cropt-invalid">Open JSON source to fix the matrix format.</div>
                }
            </LayoutContent>
            <TopBanner />
        </>
    );
};

export default MainView;
