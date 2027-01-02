import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FileDto, parentPath } from 'src/core/files/service';
import { useWorkerClient } from 'src/core/files/service/ui';
import { createSimpleContext } from 'react-concise';
import { matchAppRoute, useAppRoutes } from 'src/core/app-routes';

type FileBrowsingPersistenceProps = {};

export type FileBrowsingPersistenceValue = {
  currentPath: string,
  currentFile: FileDto | null;
};

const defaultValue: FileBrowsingPersistenceValue = {
  currentFile: null,
  currentPath: "",
};

const useFileBrowsingPersistence: (props: FileBrowsingPersistenceProps) => FileBrowsingPersistenceValue = () => {
  const location = useLocation();

  const [currentPath, setCurrentPath] = useState<string>("");
  const [currentFile, setStateCurrentFile] = useState<FileDto | null>(defaultValue.currentFile);
  const client = useWorkerClient();

  // Whether the URL names a **page** rather than a document — a prefix a plugin claimed, like the
  // boards, which live in a database and have no path in the store (see core/app-routes).
  const routes = useAppRoutes();

  // infer currentPath from router location (location can only be a folder)
  const { pathname: rawPathname } = location;
  useEffect(() => {
    const uriComponent = decodeURIComponent(rawPathname);
    // Looking up a plugin page in the store would add a phantom folder to the breadcrumb.
    if (matchAppRoute(routes, uriComponent)) return;
    const pathname = uriComponent.startsWith("/") ? uriComponent.substring(1) : uriComponent;
    let cancelled = false;

    client.getFileMetadata(pathname).then(fileDto => {
      if (cancelled) return;

      if (fileDto.isDirectory) {
        setCurrentPath(pathname);
      } else {
        const parent = parentPath(pathname);
        setCurrentPath(parent);
      }

      setStateCurrentFile(fileDto);
    }).catch(() => {
      if (cancelled) return;
      // Handle 404 / Error: Assume it's a new file if it has an extension
      // This allows creating new files by navigating to them
      const isDir = pathname.indexOf('.') === -1; // Naive check
      if (!isDir) {
        const parent = parentPath(pathname);
        setCurrentPath(parent);
        setStateCurrentFile({
          path: pathname,
          isDirectory: false,
          size: 0,
          lastModified: Date.now() // Fake
        });
      } else {
        // If it looks like a dir but failed, maybe just set path?
        setCurrentPath(pathname);
        setStateCurrentFile(null);
      }
    });
    return () => { cancelled = true; };
  }, [client, rawPathname, routes]);

  return { currentFile, currentPath };
};

const hookBasedContext = createSimpleContext(useFileBrowsingPersistence, defaultValue);

export const FileBrowsingPersistenceProvider = hookBasedContext.Provider;
export const useFileBrowsingPersistenceContext = hookBasedContext.useContext;

export const ScopedFileBrowsingProvider: React.FC<{
  value: FileBrowsingPersistenceValue;
  children?: React.ReactNode;
}> = ({ value, children }) =>
  React.createElement(hookBasedContext.Context.Provider, { value }, children);
