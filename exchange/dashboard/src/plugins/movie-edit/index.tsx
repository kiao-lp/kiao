import React from 'react';
import { ScissorOutlined } from '@ant-design/icons';
import {
    DashboardPlugin,
    lazyComponent,
    extractName,
    FileDto,
    FileLabelCmp,
    LayoutContent,
    MainViewCmp,
    TopBanner,
    useAppRoute,
    useEmbeddedDocument,
    useFileBrowsingPersistenceContext,
} from '@kiao-dashboard-core';
import { isAudioPath } from '@kiao-dashboard-kit/media-files';
import { SEGMENTS_TAB_ID } from './constants';
import { isMediaPath, supportedExtensions } from './media';
import { MovieEditProvider } from './MovieEdit-ctx';
import { useMovieHotkeys } from './useMovieHotkeys';
import iconImg from './movie-icon.svg';

const MediaPlayer = lazyComponent(() => import('./MediaPlayer').then(m => ({ default: m.MediaPlayer })));
const SegmentsPanel = lazyComponent(() => import('./SegmentsPanel').then(m => ({ default: m.SegmentsPanel })));
const TransportControls = lazyComponent(() => import('./TransportControls').then(m => ({ default: m.TransportControls })));

/** The Document and Segments tabs are siblings in the Dashboard layout. */
const OpenMovieProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const page = useAppRoute();
    const hasDocumentLayout = !page || !!page.route.panel;
    const path = hasDocumentLayout && currentFile && isMovieFile(currentFile) ? currentFile.path : undefined;
    return <MovieEditProvider path={path} audio={!!path && isAudioPath(path)}>{children}</MovieEditProvider>;
};

const MovieEditView: React.FC = () => {
    useMovieHotkeys();
    return (
        <>
            <LayoutContent additionalPanels={<TransportControls segmentsPanel={<SegmentsPanel />} />}>
                <MediaPlayer />
            </LayoutContent>
            <TopBanner />
        </>
    );
};

const MainView: MainViewCmp = () => {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const embedded = useEmbeddedDocument();

    React.useEffect(() => {
        if (currentFile) {
            document.title = extractName(currentFile.path) || 'Video';
        }
    }, [currentFile]);

    if (!currentFile) return null;

    if (!embedded) return <MovieEditView />;

    return (
        <MovieEditProvider path={currentFile.path} audio={isAudioPath(currentFile.path)}>
            <MovieEditView />
        </MovieEditProvider>
    );
};

const fileLabelCmp: FileLabelCmp = ({ file }) => {
    const fileTitle = extractName(file.path);
    return <><img src={iconImg} className="file-label-icon" alt={fileTitle} />{fileTitle}</>;
}

const isMovieFile = (file: FileDto) => !file.isDirectory && isMediaPath(file.path);

const fileConfigFor = (file: FileDto) => {
    if (!isMovieFile(file)) return null;
    return {
        fileLabelCmp,
        mainView: MainView,
    };
};

export const plugin = {
    id: 'movie-edit',
    fileConfigFor,
    fileExtensions: supportedExtensions,
    providers: [OpenMovieProvider],
    toolBars: [{
        id: SEGMENTS_TAB_ID,
        title: 'Segments',
        icon: <ScissorOutlined />,
        render: () => <SegmentsPanel />,
    }],
} satisfies DashboardPlugin;
