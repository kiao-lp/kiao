import { createContext, useCallback, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { PlaySquareOutlined } from '@ant-design/icons';
import { dcmsLinkOf } from 'kiao-worker/utils';
import {
    NameDialog, useContextMenuItems, useCreationCommand, useDocumentFileSync, useFileBrowsingPersistenceContext,
    useRefreshFileList, useToolBars, useWorkerClient, type DocumentFileSync,
} from '@kiao-dashboard-core';
import { DEMO_SUFFIX, EXAMPLE, isScript } from './script';

export const DEMO_TAB = 'demo';
export const documentation = [{ label: 'Write and play a demo', page: 'quick-guide/demo.md' }];

interface Scripts {
    path?: string;
    file: DocumentFileSync<string>;
    select: (path: string) => void;
    create: (folder: string) => void;
}

const ScriptContext = createContext<Scripts | null>(null);

export function useScripts() {
    const scripts = useContext(ScriptContext);
    if (!scripts) throw new Error('Missing Demo scripts provider');
    return scripts;
}

const textCodec = { parse: (text: string) => text, serialize: (text: string) => text };
export const useScriptFile = (path?: string) => useDocumentFileSync(path, textCodec, { conditionalWrites: true });

/** The panel keeps its script across navigation and shares its draft with the document view. */
export function ScriptsProvider({ children }: PropsWithChildren) {
    const [path, select] = useState<string>();
    const [folder, create] = useState<string>();
    const { currentFile } = useFileBrowsingPersistenceContext();
    const documentPath = currentFile && !currentFile.isDirectory ? currentFile.path : undefined;
    useEffect(() => {
        if (documentPath && isScript(documentPath)) select(documentPath);
    }, [documentPath]);

    const file = useScriptFile(path);
    const client = useWorkerClient();
    const refresh = useRefreshFileList();
    const { showTab } = useToolBars();
    const open = useCallback((path: string) => {
        select(path);
        showTab(DEMO_TAB);
    }, [showTab]);
    useCreationCommand('demo', {
        id: 'new-demo', label: 'Demo script', icon: <PlaySquareOutlined />, order: 26,
        execute: ctx => create(ctx.currentPath),
    });
    useContextMenuItems('demo', [{
        id: 'open-in-demo', label: 'Open in Demo', icon: <PlaySquareOutlined />, group: '6-actions',
        enabledWhen: ({ pointedFile }) => !!pointedFile && !pointedFile.isDirectory && isScript(pointedFile.path),
        execute: ({ pointedFile }) => { if (pointedFile) open(pointedFile.path); },
    }], [open]);

    const add = async (name: string) => {
        if (folder === undefined) return false;
        if (/[/\\]/.test(name) || name.toLowerCase() === DEMO_SUFFIX) throw new Error('Enter a file name without a folder.');
        const filename = isScript(name) ? name : name + DEMO_SUFFIX;
        const path = folder ? `${folder}/${filename}` : filename;
        if (await client.getFileMetadata(path)) throw new Error('This name is already in use. Choose another name.');
        await client.update(path, EXAMPLE);
        refresh();
        open(path);
    };

    return <ScriptContext.Provider value={{ path, file, select, create }}>
        {children}
        {folder !== undefined && <NameDialog open title="New demo script" okText="Create" label="Script name"
            inputTooltip={<strong>Script name</strong>} initialName="New Demo"
            description={`Create a ${DEMO_SUFFIX} file in ${dcmsLinkOf(folder)}.`}
            onSubmit={add} onClose={() => create(undefined)} />}
    </ScriptContext.Provider>;
}
