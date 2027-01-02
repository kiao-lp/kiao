import { useEffect } from 'react';
import {
    CodeZoomControl, LayoutContent, TopBanner, extractFileNameFn, useFileBrowsingPersistenceContext, useFileCodeZoom,
    useTextFileSync, type MainViewCmp,
} from '@kiao-dashboard-core';
import { CodeMirrorJsonEditor, JSON_SCHEMA_META_SCHEMA } from '@kiao-dashboard-kit/code-editor';

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const codeZoom = useFileCodeZoom();
    const { content, loading, onChange, onSaveKeyDown } = useTextFileSync(currentFile?.path);

    useEffect(() => {
        if (currentFile) document.title = extractFileNameFn('.schema.json')(currentFile);
    }, [currentFile]);

    return <>
        <LayoutContent additionalPanels={<CodeZoomControl {...codeZoom} />}>
            <div className="json-schema-editor" onKeyDown={onSaveKeyDown} style={{ height: '100%', width: '100%' }}>
                {loading ? <div>Loading...</div> : <CodeMirrorJsonEditor
                    value={content}
                    onChange={onChange}
                    schema={JSON_SCHEMA_META_SCHEMA}
                    fontScale={codeZoom.zoom}
                />}
            </div>
        </LayoutContent>
        <TopBanner />
    </>;
};

export default MainView;
