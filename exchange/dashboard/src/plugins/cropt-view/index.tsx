import { lazyComponent, extractFileNameFn, type DashboardPlugin, type FileDto, type FileLabelCmp } from '@kiao-dashboard-core';
import { CROPT_EXTENSION } from './cropt/lib/cropt-model';
import iconImg from './icon.svg';

const MainView = lazyComponent(() => import('./MainView'));

const fileLabelCmp: FileLabelCmp = ({ file }) => {
    const fileTitle = extractFileNameFn(CROPT_EXTENSION)(file);
    return <><img src={iconImg} className="file-label-icon" alt={fileTitle} style={{ marginRight: 4, height: 16 }} />{fileTitle}</>;
};

const fileConfigFor = (file: FileDto) => file.path.endsWith(CROPT_EXTENSION) ? {
    fileLabelCmp,
    mainView: MainView,
} : null;

export const plugin = {
    id: 'cropt-view',
    fileConfigFor,
    fileExtensions: [CROPT_EXTENSION],
} satisfies DashboardPlugin;
