import { useEffect } from 'react';
import {
    extractFileNameFn,
    IconRadioGroup,
    MainViewCmp,
    LayoutContent,
    TopBanner,
    useDocumentFileSync,
    useFileBrowsingPersistenceContext,
    useFileViewState
} from '@kiao-dashboard-core';

import { FeatMatrix } from './featmat';
import type { Feature, Option, RequirementList } from './featmat';
import './featmat-view.css';

import { CodeMirrorJsonEditor } from '@kiao-dashboard-kit/code-editor';

import { Spin } from 'antd';
import { TableOutlined, CodeOutlined } from '@ant-design/icons';

const extension = ".fmat.json";

type Mode = 'view' | 'edit';

interface FeatMatData {
    features: Feature[];
    options: Option[];
    requirements?: RequirementList[];
}

// Only the JSON source is edited.
const FEATMAT_CODEC = {
    parse: (text: string) => JSON.parse(text) as FeatMatData,
    serialize: (data: FeatMatData) => JSON.stringify(data, null, 2),
};

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();

    const { doc: parsedData, text: rawContent, loading, onTextChange } =
        useDocumentFileSync(currentFile?.path, FEATMAT_CODEC);

    // Table or JSON source, remembered per matrix.
    const [view, setView] = useFileViewState('featmat', { mode: 'view' as Mode });
    const mode = view.mode;
    const setMode = (m: Mode) => setView({ mode: m });

    useEffect(() => {
        if (currentFile) document.title = extractFileNameFn(extension)(currentFile);
    }, [currentFile]);

    const controls = (
        <IconRadioGroup<Mode>
            label="Feature matrix view"
            value={mode}
            onChange={setMode}
            options={[
                { value: 'view', icon: <TableOutlined />, label: 'Feature matrix' },
                { value: 'edit', icon: <CodeOutlined />, label: 'JSON source' },
            ]}
        />
    );

    return (
        <>
            <LayoutContent additionalPanels={controls}>
                {loading
                    ? <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}><Spin /></div>
                    : mode === 'edit'
                        ? <CodeMirrorJsonEditor value={rawContent} onChange={onTextChange} />
                        : parsedData
                            ? <div style={{ padding: 16, overflow: 'auto', height: '100%' }}>
                                <FeatMatrix
                                    features={parsedData.features}
                                    options={parsedData.options}
                                    requirements={parsedData.requirements}
                                />
                            </div>
                            : <div style={{ padding: 20, color: 'var(--code, red)' }}>Invalid JSON — switch to edit mode to fix.</div>
                }
            </LayoutContent>
            <TopBanner />
        </>
    );
};

export default MainView;
