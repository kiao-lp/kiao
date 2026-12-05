import React, { useId } from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { CommitInput, IconButton, useFileDrop, useFilesDrop } from '@kiao-dashboard-core';
import { dcmsLinkOf, extractName } from 'kiao-worker/utils';
import type { ContextGroup } from '../service/types';
import type { GroupEdit } from '../Hybridflow-ctx';
import { folderLink } from '../flowNodeSettings';
import { GroupValuesEditor } from './GroupValuesEditor';
import styles from '../Hybridflow.module.css';

export const GroupFields: React.FC<{
    group: ContextGroup;
    label: 'Board' | 'Workflow';
    folder?: string;
    save: (edit: GroupEdit) => Promise<boolean>;
}> = ({ group, label, folder = '', save }) => {
    const folderId = useId();
    const descriptionId = useId();
    const setFolder = (value: string) => {
        if (value !== folder) void save({ folder: value });
    };
    const folderDrop = useFileDrop(file => {
        if (file.isDirectory) setFolder(dcmsLinkOf(file.path));
    });
    const filesDrop = useFilesDrop(dropped => {
        const links = dropped.map(file => dcmsLinkOf(file.path));
        void save(current => {
            const existing = current.files ?? [];
            const files = Array.from(new Set([...existing, ...links]));
            return files.length === existing.length ? null : { files };
        });
    });
    const removeFile = (path: string) => {
        void save(current => current.files?.includes(path)
            ? { files: current.files.filter(file => file !== path) }
            : null);
    };

    return (
        <>
            <div className={styles.groupField}>
                <label htmlFor={descriptionId}>Short description</label>
                <CommitInput id={descriptionId} value={group.description ?? ''}
                    placeholder={`What this ${label.toLowerCase()} is for`}
                    onCommit={description => {
                        if (description !== (group.description ?? '')) void save({ description });
                    }} />
            </div>
            <div className={styles.groupField}>
                <label htmlFor={folderId}>Folder</label>
                <CommitInput
                    id={folderId}
                    value={folder}
                    placeholder={`/${label.toLowerCase()}-folder`}
                    className={folderDrop.dropping ? styles.groupFolderDrop : undefined}
                    onCommit={value => setFolder(folderLink(value) ?? '')}
                    {...folderDrop.dropProps}
                />
            </div>
            <div className={styles.groupSections}>
                <section className={styles.groupSection} aria-label="Files" {...filesDrop.dropProps}>
                    <div>Files</div>
                    <div className={[styles.groupFiles, filesDrop.dropping && styles.groupFilesDrop].filter(Boolean).join(' ')}>
                        {group.files?.length ? (
                            <ul>
                                {group.files.map(file => (
                                    <li key={file}>
                                        <span title={file}>{extractName(file)}</span>
                                        <IconButton
                                            danger
                                            label={`Remove ${file}`}
                                            icon={<CloseOutlined />}
                                            onClick={() => removeFile(file)}
                                        />
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className={styles.groupDropHint}>Drop files or folders from the File tree.</div>
                        )}
                    </div>
                </section>
                <GroupValuesEditor group={group} label={label} save={save} />
            </div>
        </>
    );
};
