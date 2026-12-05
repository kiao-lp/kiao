import React, { useMemo, useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, Select } from 'antd';
import { IconButton, InProgressFeedback, useConfirmation } from '@kiao-dashboard-core';
import type { ResourceClient } from '../Client';
import { agentMetadata, fileOptions, manifest, newResource, newResourceOptions, type NewResourceType } from '../packageFiles';
import type { AgenticResourceDto } from '../types';
import type { usePackageOperations } from '../usePackageOperations';
import type { useResourceSource } from '../useResourceSource';
import styles from './PackageEditor.module.css';

interface Props {
    client: ResourceClient;
    resource: AgenticResourceDto;
    path?: string;
    select: (path: string) => void;
    source: ReturnType<typeof useResourceSource>;
    operations: ReturnType<typeof usePackageOperations>;
    onFilesChanged: (removed?: string, added?: string) => Promise<void>;
}

export const PackageFiles: React.FC<Props> = ({ client, resource, path, select, source, operations, onFilesChanged }) => {
    const confirm = useConfirmation();
    const [action, setAction] = useState<'add' | 'rename'>();
    const [type, setType] = useState<NewResourceType>('skill');
    const [input, setInput] = useState('');
    const { file, readError, saveError } = source;
    const { active, busy, run } = operations;
    const options = useMemo(() => fileOptions(resource.files), [resource.files]);
    const readOnly = !!resource.agentDefinition && path === agentMetadata;
    const canChangePath = !!file?.target.revision && !readOnly && path !== resource.agentDefinition && path !== manifest;

    const begin = (next: 'add' | 'rename') => {
        operations.dismissError();
        setType('skill');
        setInput(next === 'rename' ? path ?? '' : '');
        setAction(next);
    };
    const example = type === 'file' ? 'docs/reference.md' : 'release-review';
    const nextFile = newResource(action === 'rename' ? 'file' : type, input);
    const canSubmit = !!nextFile?.path && !resource.files.includes(nextFile.path);
    const close = () => {
        if (busy) return;
        setAction(undefined);
        operations.dismissError();
    };
    const submit = async () => {
        if (!action || !canSubmit || !nextFile) return;
        const added = nextFile.path;
        await run(action, async () => {
            if (action === 'add') {
                await client.createResourceFile(resource.name, nextFile);
            } else {
                const revision = file?.target.revision;
                if (!path || !revision) return;
                await client.moveResourceFile(resource.name, path, added, revision);
            }
            setAction(undefined);
            await onFilesChanged(action === 'rename' ? path : undefined, added);
        });
    };

    const remove = () => {
        if (!path || !file?.target.revision) return;
        const target = file.target;
        confirm({
            title: 'Delete resource file?',
            description: <p>Remove <code className={styles.path}>{path}</code> from the draft.</p>,
            onConfirm: () => run('delete', async () => {
                await client.deleteResourceFile(resource.name, path, target.revision!);
                await onFilesChanged(path);
            }),
        });
    };

    return <div className={styles.field}>
        <div className={styles.fileBar}>
            <Select aria-label="Resource file" value={path} disabled={busy || !options.length} options={options}
                showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a resource file" popupMatchSelectWidth={false}
                className={styles.filePicker} onChange={next => { void run('navigate', () => select(next)); }} />
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} disabled={busy} onClick={() => begin('add')}>Add resource</Button>
            {canChangePath && <>
                <IconButton label="Rename file" tooltip icon={<EditOutlined />} disabled={busy} onClick={() => begin('rename')} />
                <IconButton label="Delete file" tooltip danger icon={<DeleteOutlined />} disabled={busy} onClick={remove} />
            </>}
        </div>
        {!options.length && <span className={styles.meta}>No source files in this package.</span>}
        {path && !file && !readError && <InProgressFeedback label="Loading resource file…" />}
        {readError && <Alert type="error" showIcon title={readError}
            action={<Button size="small" disabled={busy} onClick={() => void source.reload()}>Try again</Button>} />}
        {saveError && <Alert type="error" showIcon title="Could not save the resource file" description={saveError}
            action={<div className={styles.row}>
                <Button size="small" disabled={busy} onClick={() => void source.retrySave()}>Retry save</Button>
                <Button size="small" disabled={busy} onClick={() => void source.reload()}>Reload file</Button>
            </div>} />}
        {readOnly && <span className={styles.meta}>Edit identity and defaults in Overview.</span>}
        {file?.binary && <span className={styles.meta}>Binary file. Text editing is unavailable.</span>}
        {file && !file.binary && <Input.TextArea aria-label="Resource source" className={styles.source}
            value={file.content} readOnly={readOnly} disabled={busy} spellCheck={false}
            autoSize={{ minRows: 9, maxRows: 30 }} onChange={event => source.change(event.target.value)} />}
        {file && file.content !== file.saved && !saveError && <InProgressFeedback label="Saving resource file…" />}
        <Modal open={!!action} title={action === 'rename' ? 'Rename resource file' : 'Add resource'} destroyOnHidden
            footer={[
                <Button key="cancel" disabled={busy} onClick={close}>Cancel</Button>,
                <Button key="apply" type="primary" disabled={!canSubmit || busy}
                    loading={active?.operation === action} onClick={() => void submit()}>
                    {action === 'rename' ? 'Rename' : 'Create'}
                </Button>,
            ]} mask={{ closable: false }} keyboard={!busy} closable={!busy} onCancel={close}>
            <div className={styles.field}>
                {action === 'add' && <Select aria-label="Resource type" value={type} disabled={busy}
                    options={newResourceOptions} onChange={value => { setType(value); setInput(''); }} />}
                <Input value={input} autoFocus disabled={busy} onChange={event => setInput(event.target.value)}
                    aria-label={action === 'rename' || type === 'file' ? 'File path' : 'Resource name'}
                    placeholder={action === 'rename' ? 'Path within the package' : example} onPressEnter={() => void submit()} />
                {action === 'add' && type !== 'file' && <span className={styles.meta}>
                    {nextFile?.path ?? newResource(type, example)?.path}
                </span>}
                {input.trim() && !canSubmit && <span className={styles.meta}>
                    {nextFile?.path ? 'A file already has this path.' : 'Use lowercase letters, digits and hyphens.'}
                </span>}
                {operations.error?.operation === action && operations.error && <Alert type="error" showIcon title={operations.error.detail} />}
                {saveError && <Alert type="error" showIcon title={saveError} />}
            </div>
        </Modal>
    </div>;
};
