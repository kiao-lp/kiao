import React from 'react';
import { FileDto, extractName } from 'src/core/files/service';
import { FolderBrowserCmp } from './FolderBrowser-cmp';
import { FileGridCmp } from '../view-mode/FileGrid-cmp';
import { useViewMode } from '../view-mode/ViewMode-ctx';
import { FileBrowserControls } from './FileBrowserControls';

import iconImg from './folder-yellow.svg';
import { FileLabelCmp, MainViewCmp, DashboardPlugin } from '../../extensibility/FileBasedPlugin';

import { LayoutContent, TopBanner, useFileBrowsingPersistenceContext } from '@kiao-dashboard-core';

const folderTopics = [
  { label: 'Browse and search files', page: 'dcms/files.md#browse-and-search' },
  { label: 'Add and move files', page: 'dcms/files.md#add-and-move-files' },
  { label: 'Review uploads', page: 'dcms/files.md#review-uploads' },
];

const FolderView: React.FC = () => {
  const { currentPath } = useFileBrowsingPersistenceContext();
  const { mode } = useViewMode(currentPath);

  return mode === 'grid' ? <FileGridCmp /> : <FolderBrowserCmp />;
};

const mainView: MainViewCmp = () => {
  const { currentFile } = useFileBrowsingPersistenceContext();

  React.useEffect(() => {
    if (currentFile) {
      document.title = extractTitle(currentFile);
    }
  }, [currentFile]);

  return (
    <>
      <LayoutContent additionalPanels={<FileBrowserControls />} documentation={folderTopics}>
        <FolderView />
      </LayoutContent>
      <TopBanner />
    </>
  )
};

const extractTitle = (file: FileDto) => extractName(file.path);

const fileLabelCmp: FileLabelCmp = ({ file }) =>
  <><img src={iconImg} className="file-label-icon" alt={extractTitle(file)} />{extractTitle(file)}</>;

const fileConfigFor = (file: FileDto) => file.isDirectory ? {
  fileLabelCmp,

  mainView,
} : null;

// Claims any directory; no creation command or toolbar tab.
export const plugin: DashboardPlugin = {
  id: 'folder-browser',
  fileConfigFor,
};
