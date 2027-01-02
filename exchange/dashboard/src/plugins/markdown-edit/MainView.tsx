import React, { useEffect, useState } from 'react';
import { message } from '@kiao-dashboard-core';
import { NodeIndexOutlined } from '@ant-design/icons';
import { WorkerError } from 'kiao-worker';
import {
    IconButton,
    MainViewCmp,
    LayoutContent,
    TopBanner,
    useFileBrowsingPersistenceContext,
    useFileCodeZoom,
    useRefreshFileList,
    useSecondaryDocument,
    useWorkerClient,
} from '@kiao-dashboard-core';
import { MarkdownFileEditor } from './MarkdownEditor';
import { markdownTitle } from '@kiao-dashboard-kit/markdown';
import { MarkdownEditorToolbar, TableOfContentsMenu, useMarkdownEditorControls } from '@kiao-dashboard-kit/markdown-editor';
import { MarkdownDocumentProvider, useMarkdownDocument } from './MarkdownDocument';
import { MarkdownMetadataControls } from './MarkdownMetadataControls';

const mindmapExtension = ".mmap.json";
const markdownTopics = [
    { label: 'Read and edit Markdown', page: 'dcms/markdown.md' },
    { label: 'Share a passage', page: 'dcms/markdown.md#share-a-passage' },
    { label: 'Set document metadata', page: 'dcms/markdown.md#document-metadata' },
    { label: 'Export to PDF or Word', page: 'dcms/markdown.md#exports' },
];

const MindmapToggle: React.FC = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const secondary = useSecondaryDocument();
    const client = useWorkerClient();
    const refreshFileList = useRefreshFileList();
    const [creating, setCreating] = useState(false);

    if (!currentFile || currentFile.path.endsWith(mindmapExtension)) return null;

    const path = `${currentFile.path}${mindmapExtension}`;
    const open = secondary.file?.path === path;

    const toggle = async () => {
        if (open) {
            secondary.close();
            return;
        }
        setCreating(true);
        try {
            let exists = true;
            try {
                exists = (await client.getFileMetadata(path)) != null;
            } catch (error) {
                if (error instanceof WorkerError && error.response.status === 404) exists = false;
                else throw error;
            }
            if (!exists) {
                await client.saveDocument(path, {
                    content: { elements: { notes: [], relations: [] } },
                    docType: 'QuickMindmap',
                    docId: crypto.randomUUID(),
                    docTypeVersion: 1,
                    createdAt: new Date().toISOString(),
                });
                refreshFileList();
            }
            secondary.open({ path, isDirectory: false, size: 0, lastModified: 0 });
        } catch {
            message.error(`Could not open ${path.split('/').pop()}`);
        } finally {
            setCreating(false);
        }
    };

    return (
        <IconButton
            label={`${open ? 'Hide' : 'Show'} Mindmap`}
            tooltip
            icon={<NodeIndexOutlined />}
            loading={creating}
            aria-expanded={open}
            style={{ color: open ? 'var(--link)' : undefined, opacity: open ? 1 : 0.5 }}
            onClick={toggle}
        />
    );
};

const MarkdownView: MainViewCmp = () => {
    const controls = useMarkdownEditorControls({ defaultShowSource: false, defaultShowPreview: true });
    const codeZoom = useFileCodeZoom();
    const { content } = useMarkdownDocument();

    const { currentFile } = useFileBrowsingPersistenceContext();
    useEffect(() => {
        if (currentFile) document.title = markdownTitle(currentFile.path) ?? '';
    }, [currentFile]);

    return (
        <>
            <LayoutContent documentation={markdownTopics} additionalPanels={<>
                <MarkdownMetadataControls />
                <MarkdownEditorToolbar {...controls.toolbarProps} codeZoom={codeZoom} />
                <MindmapToggle />
                <TableOfContentsMenu
                    value={content}
                    onNavigate={(line) => controls.editorRef.current?.goToLine(line)}
                />
            </>}>
                <MarkdownFileEditor ref={controls.editorRef} {...controls.bodyProps} sourceFontScale={codeZoom.zoom} />
            </LayoutContent>
            <TopBanner />
        </>
    );
};

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    return (
        <MarkdownDocumentProvider key={currentFile?.path}>
            <MarkdownView />
        </MarkdownDocumentProvider>
    );
};

export default MainView;
