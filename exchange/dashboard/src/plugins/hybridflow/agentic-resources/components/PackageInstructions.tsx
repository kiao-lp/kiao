import React, { useId, useLayoutEffect, useState } from 'react';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Input, theme } from 'antd';
import { IconButton, InProgressFeedback, Tooltip, useConfirmation, type FileSource } from '@kiao-dashboard-core';
import type { ResourceClient } from '../Client';
import { newResource } from '../packageFiles';
import type { AgenticResourceDto } from '../types';
import type { usePackageOperations } from '../usePackageOperations';
import { useResourceSource } from '../useResourceSource';
import styles from './PackageEditor.module.css';

interface Props {
    client: ResourceClient;
    files: FileSource;
    resource: AgenticResourceDto;
    operations: ReturnType<typeof usePackageOperations>;
    flushes: Map<string, () => Promise<boolean>>;
    saveInOrder: (save: () => Promise<void>) => Promise<void>;
    onSaved: () => Promise<unknown>;
    onFilesChanged: (removed?: string, added?: string) => Promise<void>;
    reloadKey: number;
    disabled: boolean;
}

function PackageInstruction({ client, files, resource, operations, flushes, saveInOrder, onSaved, onFilesChanged, disabled, path }: Props & { path: string }) {
    const confirm = useConfirmation();
    const source = useResourceSource(files, path, onSaved, saveInOrder);
    const { file, flush, readError, saveError } = source;
    const busy = operations.busy || disabled;
    useLayoutEffect(() => {
        flushes.set(path, flush);
        return () => { flushes.delete(path); };
    }, [flushes, path, flush]);

    const remove = () => {
        const target = file?.target;
        if (!target?.revision) return;
        confirm({
            title: 'Delete instruction file?',
            description: <p>Remove <code className={styles.path}>{path}</code> from the draft.</p>,
            onConfirm: () => operations.run('delete', async () => {
                await client.deleteResourceFile(resource.name, path, target.revision!);
                await onFilesChanged(path);
            }),
        });
    };

    return <div className="kiao-form-stack">
        <div className={`kiao-form-row ${styles.instructionHeader}`}>
            <code className={styles.path}>{path}</code>
            <IconButton label={`Delete ${path}`} tooltip={<strong>Delete instruction file</strong>}
                icon={<DeleteOutlined />} danger disabled={busy || !file?.target.revision} onClick={remove} />
        </div>
        {!file && !readError && <InProgressFeedback label="Loading instruction…" />}
        {readError && <Alert type="error" showIcon title={readError}
            action={<Button size="small" disabled={busy} onClick={() => void source.reload()}>Retry</Button>} />}
        {file?.binary && <span className={styles.meta}>Binary file. Text editing is unavailable.</span>}
        {file && !file.binary && <Input.TextArea aria-label={path} size="small" className={`${styles.source} kiao-form-autosize`}
            value={file.content} autoSize disabled={busy} spellCheck={false} onChange={event => source.change(event.target.value)} />}
        {file && file.content !== file.saved && !saveError && <InProgressFeedback label="Saving instruction…" />}
        {saveError && <Alert type="error" showIcon title="Could not save the instruction" description={saveError}
            action={<div className="kiao-form-row">
                <Button size="small" disabled={busy} onClick={() => void source.retrySave()}>Retry save</Button>
                <Button size="small" disabled={busy} onClick={() => void source.reload()}>Reload file</Button>
            </div>} />}
    </div>;
}

export function PackageInstructions(props: Props) {
    const { client, resource, operations, onFilesChanged, reloadKey, disabled } = props;
    const { token } = theme.useToken();
    const [input, setInput] = useState<string>();
    const validationId = useId();
    const paths = resource.instructionFiles ?? [];
    const busy = operations.busy || disabled;
    const next = input === undefined ? null : newResource('instructions', input);
    const invalid = input?.trim() && (!next || paths.includes(next.path));
    const submit = () => {
        if (!next || invalid) return;
        void operations.run('add', async () => {
            await client.createResourceFile(resource.name, next);
            setInput(undefined);
            await onFilesChanged(undefined, next.path);
        });
    };

    return <section aria-label="Instructions" className="kiao-compact-form kiao-form-stack">
        <div className={`kiao-form-row ${styles.instructionHeader}`}>
            <span className={styles.label}>Instructions</span>
            {input === undefined && <IconButton label="Add instruction" tooltip icon={<PlusOutlined />} disabled={busy} onClick={() => {
                operations.dismissError();
                setInput('');
            }} />}
        </div>
        {input !== undefined && <form className="kiao-form-stack" onSubmit={event => { event.preventDefault(); submit(); }}>
            <div className="kiao-form-row">
                <Tooltip title={<><strong>Instruction name</strong>{' '}
                    <span aria-hidden style={{ color: token.colorError }}>*</span></>} trigger={['hover', 'focus']}>
                    <Input className={styles.instructionName} size="small" aria-label="Instruction name" placeholder="release-review"
                        required autoFocus disabled={busy} value={input} status={invalid ? 'error' : undefined}
                        aria-invalid={!!invalid} aria-describedby={invalid ? validationId : undefined}
                        onChange={event => setInput(event.target.value)} />
                </Tooltip>
                <Button size="small" type="primary" htmlType="submit" disabled={busy || !next || !!invalid}
                    loading={operations.active?.operation === 'add'}>Create</Button>
                <Button size="small" disabled={busy} onClick={() => setInput(undefined)}>Cancel</Button>
            </div>
            {invalid && <span id={validationId} role="alert">{next ? 'A file already has this name.' : 'Use lowercase letters, digits and hyphens.'}</span>}
        </form>}
        {!paths.length && input === undefined && <span className={styles.meta}>No instruction files.</span>}
        {paths.map(path => <PackageInstruction key={`${reloadKey}:${path}`} {...props} path={path} />)}
    </section>;
}
