import { useEffect } from 'react';
import { TextEditor } from '@kiao-dashboard-kit/text-editor';
import {
    FileDto,
    DashboardPlugin,
    extractName,
    extractFileNameFn,
    FileLabelCmp,
    MainViewCmp,
    LayoutContent,
    CodeZoomControl,
    TopBanner,
    useFileBrowsingPersistenceContext,
    useFileCodeZoom,
} from '@kiao-dashboard-core';
import { TextCreationPlugin } from './TextCreationPlugin';
import { FileTextOutlined } from '@ant-design/icons';

const scriptExtensions = ['.bat', '.cmd', '.csh', '.fish', '.tcsh'];

// Plain text this plugin owns. `.cls` is a class file in the LaTeX sense — a text source no
// other plugin claims — not the compiled kind, which is not text at all. `.csv` and `.tsv` are
// read as the tabular text they are, including the `.index.csv` a workbook or a PDF leaves beside
// itself; no syntax colours them, so no viewer claims them.
const extensions = [".txt", ".jsonl", ".csv", ".tsv", ".cls", ...scriptExtensions];

// The store's declaration of exclusions from automatic document passes (see /agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md)
// is plain text whose name is `.kiao-files` entire, and it sits at the root of every store. Without
// this it would be the one file a user can see and cannot open. It stays out of `extensions`, which
// also drives the rename modal's name/extension split: this name is the whole thing, and renaming
// it away from it is exactly what stops it working.
const openable = [...extensions, ".kiao-files"];

const extensionFor = (file: FileDto) => {
    const path = file.path.toLowerCase();
    return openable.find(extension => path.endsWith(extension));
};

const fileTitleFor = (file: FileDto) => {
    const extension = extensionFor(file);
    if (!extension || scriptExtensions.includes(extension)) return extractName(file.path);
    return extractFileNameFn(extension)(file) || extractName(file.path);
};

const fileLabelCmp: FileLabelCmp = ({ file }) => {
    const fileTitle = fileTitleFor(file);
    return <><FileTextOutlined style={{ marginRight: 4 }} />{fileTitle}</>;
};

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const codeZoom = useFileCodeZoom();

    useEffect(() => {
        if (currentFile) document.title = fileTitleFor(currentFile);
    }, [currentFile]);

    return (
        <>
            <LayoutContent additionalPanels={<CodeZoomControl {...codeZoom} />}>
                <TextEditor fontScale={codeZoom.zoom} />
            </LayoutContent>
            <TopBanner />
        </>
    );
};

const fileConfigFor = (file: FileDto) => extensionFor(file) ? {
    fileLabelCmp,
    mainView: MainView,
} : null;

export const plugin = {
    id: 'text-edit',
    fileConfigFor,
    fileExtensions: extensions,
    // Generic like code-edit's: `.jsonl` is any line-delimited JSON, and an `.actlog.jsonl` is
    // the activity log's. Looked at only once the specific claimants have passed.
    fallback: true,
    CreationProvider: TextCreationPlugin,
} satisfies DashboardPlugin;
