import { lazyComponent, type DashboardPlugin, type FileDto, type FileLabelCmp } from '@kiao-dashboard-core';
import { markdownExtensions, markdownTitle } from '@kiao-dashboard-kit/markdown';
import iconImg from './markdown-icon.svg';
import { MarkdownCreationPlugin } from './MarkdownCreationPlugin';
import { StaticVersionPlugin } from './StaticVersionPlugin';
import { RenderDiagramsPlugin } from './RenderDiagramsPlugin';

const MainView = lazyComponent(() => import('./MainView'));

const fileLabelCmp: FileLabelCmp = ({ file }) => {
    const fileTitle = markdownTitle(file.path);
    return <><img src={iconImg} className="file-label-icon" alt={fileTitle} />{fileTitle}</>;
};

const fileConfigFor = (file: FileDto) => markdownTitle(file.path) !== undefined ? {
    fileLabelCmp,
    mainView: MainView,
} : null;

export const plugin = {
    id: 'markdown-edit',
    fileConfigFor,
    fileExtensions: markdownExtensions,
    CreationProvider: MarkdownCreationPlugin,
    providers: [StaticVersionPlugin, RenderDiagramsPlugin],
} satisfies DashboardPlugin;
