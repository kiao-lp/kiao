import React, { useCallback, useEffect, useId, useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, Select, theme } from 'antd';
import { FileTree, InProgressFeedback, parentPath, SplitRow, storePathOfImage, Tooltip, useConfirmation, type FileDto, type FileSource } from '@kiao-dashboard-core';
import { MarkdownEditorBody, MarkdownEditorToolbar, useLocalMarkdownEditorControls } from '@kiao-dashboard-kit/markdown-editor';
import { markdownTitle } from '@kiao-dashboard-kit/markdown';
import type { ResourceClient } from '../Client';
import { agentMetadata, manifest, newResource, newResourceOptions, type NewResourceType } from '../packageFiles';
import { resourceLabel } from '../resourceLabel';
import type { AgenticResourceDto } from '../types';
import type { usePackageOperations } from '../usePackageOperations';
import type { useResourceSource } from '../useResourceSource';
import styles from './PackageEditor.module.css';

interface Props {
    client: ResourceClient;
    files: FileSource;
    resource: AgenticResourceDto;
    path?: string;
    select: (path: string) => void;
    revision: number;
    source: ReturnType<typeof useResourceSource>;
    operations: ReturnType<typeof usePackageOperations>;
    onFilesChanged: (removed?: string, added?: string) => Promise<void>;
}

interface MarkdownFileProps {
    files: FileSource;
    path: string;
    content: string;
    onChange?: (content: string) => void;
    onOpen: (path: string) => void;
    busy: boolean;
}

function PackageMarkdownFile({ files, path, content, onChange, onOpen, busy }: MarkdownFileProps) {
    const controls = useLocalMarkdownEditorControls({ defaultShowSource: false });
    const splitId = useId();
    const folder = parentPath(path);
    const name = markdownTitle(path);
    const renderLink = useCallback(({ href, children }: React.ComponentPropsWithoutRef<'a'>) => {
        if (!href || /^(?:[a-z][a-z\d+.-]*:|[?#/])/i.test(href)) return undefined;
        const relative = href.split(/[?#]/, 1)[0];
        let decoded: string;
        try { decoded = decodeURIComponent(relative); } catch { decoded = relative; }
        return <button type="button" role="link" className={styles.sourceLink}
            onClick={() => onOpen(storePathOfImage(decoded, folder))}>{children}</button>;
    }, [folder, onOpen]);

    return <div className={styles.field} inert={busy}>
        <div className={styles.markdownToolbar}>
            <MarkdownEditorToolbar {...controls.toolbarProps} readOnly={!onChange} />
        </div>
        <MarkdownEditorBody {...controls.bodyProps} ref={controls.editorRef} value={content} onChange={onChange}
            pdfTitle={name} documentFolder={folder} fileSource={files} renderLink={renderLink}
            imageDocumentName={name} splitId={splitId} style={{ flex: 'none', height: 'clamp(12rem, 55vh, 32rem)' }} />
    </div>;
}

type Action = { kind: 'add' } | { kind: 'rename'; path: string; revision: string };

export const PackageFiles: React.FC<Props> = ({ client, files, resource, path, select, revision, source, operations, onFilesChanged }) => {
    const confirm = useConfirmation();
    const { token } = theme.useToken();
    const [action, setAction] = useState<Action>();
    const [type, setType] = useState<NewResourceType>('skill');
    const [input, setInput] = useState('');
    const { file, readError, saveError } = source;
    const { active, busy, run } = operations;
    const readOnly = !!resource.path || (!!resource.agentDefinition && path === agentMetadata);

    const open = useCallback((next: string) => {
        if (next !== path) void run('navigate', () => select(next));
    }, [path, run, select]);
    const add = (folder?: string) => {
        operations.dismissError();
        setType(folder ? 'file' : 'skill');
        setInput(folder ? folder + '/' : '');
        setAction({ kind: 'add' });
    };
    const editPath = (kind: 'rename' | 'delete', target: string) => run('navigate', async () => {
        // Flush first so a menu opened while typing uses the revision actually saved.
        const revision = file?.target.path === target ? file.target.revision : (await files.getFileSnapshot(target, 'HEAD')).revision;
        if (kind === 'rename') {
            setAction({ kind, path: target, revision });
            setInput(target);
        } else {
            confirm({
                title: 'Delete resource file?',
                description: <p>Remove <code className={styles.path}>{target}</code> from the draft.</p>,
                onConfirm: () => run('delete', async () => {
                    await client.deleteResourceFile(resource.name, target, revision);
                    await onFilesChanged(target);
                }),
            });
        }
    });
    const menuItems = (entry: FileDto) => {
        if (resource.path) return [];
        if (entry.isDirectory) return [{ key: 'add', label: 'Add resource', icon: <PlusOutlined aria-hidden />, onClick: () => add(entry.path) }];
        if (entry.path === manifest || entry.path === resource.agentDefinition ||
            (resource.agentDefinition && entry.path === agentMetadata)) return [];
        return [
            { key: 'rename', label: 'Rename file', icon: <EditOutlined aria-hidden />, onClick: () => { void editPath('rename', entry.path); } },
            { key: 'delete', label: 'Delete file', danger: true, icon: <DeleteOutlined aria-hidden />, onClick: () => { void editPath('delete', entry.path); } },
        ];
    };

    const rename = action?.kind === 'rename';
    const example = type === 'file' ? 'docs/reference.md' : 'release-review';
    const nextFile = newResource(rename ? 'file' : type, input);
    const destination = action && nextFile?.path;
    const [occupied, setOccupied] = useState<string>();
    useEffect(() => {
        if (!destination || destination.endsWith('/')) return;
        let current = true;
        const timer = window.setTimeout(() => {
            void files.getFileMetadata(destination).then(entry => {
                if (current) setOccupied(entry ? destination : undefined);
            }).catch(() => { /* The create or move command reports a failure on submit. */ });
        }, 180);
        return () => { current = false; window.clearTimeout(timer); };
    }, [destination, files]);
    const canSubmit = !!destination && !destination.endsWith('/') && destination !== occupied;
    const close = () => {
        if (busy) return;
        setAction(undefined);
        operations.dismissError();
    };
    const submit = async () => {
        if (!action || !canSubmit || !nextFile) return;
        const added = nextFile.path;
        await run(action.kind, async () => {
            if (action.kind === 'add') await client.createResourceFile(resource.name, nextFile);
            else await client.moveResourceFile(resource.name, action.path, added, action.revision);
            setAction(undefined);
            await onFilesChanged(action.kind === 'rename' ? action.path : undefined, added);
        });
    };

    const editor = <div className={styles.field}>
        {path && <code className={styles.path}>{path}</code>}
        {!path && <span className={styles.meta}>{resource.entryFile ? 'Choose a file to edit.' : 'No source files in this package.'}</span>}
        {path && !file && !readError && <InProgressFeedback label="Loading resource file…" />}
        {readError && <Alert type="error" showIcon title={readError}
            action={<Button size="small" disabled={busy} onClick={() => void source.reload()}>Try again</Button>} />}
        {saveError && <Alert type="error" showIcon title="Could not save the resource file" description={saveError}
            action={<div className={styles.row}>
                <Button size="small" disabled={busy} onClick={() => void source.retrySave()}>Retry save</Button>
                <Button size="small" disabled={busy} onClick={() => void source.reload()}>Reload file</Button>
            </div>} />}
        {!resource.path && readOnly && <span className={styles.meta}>Edit identity and defaults in Overview.</span>}
        {file?.binary && <span className={styles.meta}>Binary file. Text editing is unavailable.</span>}
        {file && !file.binary && (markdownTitle(file.target.path) !== undefined
            ? <PackageMarkdownFile key={file.target.path} files={files} path={file.target.path} content={file.content}
                onChange={readOnly ? undefined : source.change} onOpen={open} busy={busy} />
            : <Input.TextArea aria-label="Resource source" className={styles.source}
                value={file.content} readOnly={readOnly} disabled={busy} spellCheck={false}
                autoSize={{ minRows: 9, maxRows: 30 }} onChange={event => source.change(event.target.value)} />)}
        {file && file.content !== file.saved && !saveError && <InProgressFeedback label="Saving resource file…" />}
    </div>;

    const fieldLabel = rename || type === 'file' ? 'File path' : 'Resource name';
    const invalid = !!input.trim() && !canSubmit;
    return <div className={styles.field}>
        <SplitRow id={`package-files-${resource.name}`} defaultWeights={{ tree: 1, editor: 2 }} parts={[
            { name: 'tree', className: styles.treePane, children: <>
                {!resource.path && <Button size="small" icon={<PlusOutlined aria-hidden />} disabled={busy} onClick={() => add()}>Add resource</Button>}
                <div inert={busy}><FileTree source={files} rootLabel={resourceLabel(resource)} selectedPath={path}
                    onOpen={open} menuItems={menuItems} revision={revision} /></div>
            </> },
            { name: 'editor', className: styles.sourcePane, children: editor },
        ]} />
        <Modal open={!!action} title={rename ? 'Rename resource file' : 'Add resource'} destroyOnHidden
            footer={[
                <Button key="cancel" disabled={busy} onClick={close}>Cancel</Button>,
                <Button key="apply" type="primary" disabled={!canSubmit || busy}
                    loading={active?.operation === action?.kind} onClick={() => void submit()}>
                    {rename ? 'Rename' : 'Create'}
                </Button>,
            ]} mask={{ closable: false }} keyboard={!busy} closable={!busy} onCancel={close}>
            <div className="kiao-compact-form"><div className="kiao-form-stack">
                {action?.kind === 'add' && <Select size="small" aria-label="Resource type" value={type} disabled={busy}
                    options={newResourceOptions} onChange={value => { setType(value); setInput(''); }} />}
                <Tooltip title={<><strong>{fieldLabel}</strong>{' '}<span aria-hidden style={{ color: token.colorError }}>*</span></>}
                    trigger={['hover', 'focus']}>
                    <Input size="small" value={input} autoFocus required disabled={busy} onChange={event => setInput(event.target.value)}
                        aria-label={fieldLabel} aria-invalid={invalid} placeholder={rename ? 'Path within the package' : example}
                        onPressEnter={() => void submit()} />
                </Tooltip>
                {action?.kind === 'add' && type !== 'file' && <span className={styles.meta}>
                    {nextFile?.path ?? newResource(type, example)?.path}
                </span>}
                {invalid && <span role="alert" className={styles.meta}>
                    {nextFile?.path ? 'Choose an available file path.' : 'Use lowercase letters, digits and hyphens.'}
                </span>}
                {operations.error?.operation === action?.kind && operations.error && <Alert type="error" showIcon title={operations.error.detail} />}
                {saveError && <Alert type="error" showIcon title={saveError} />}
            </div></div>
        </Modal>
    </div>;
};
