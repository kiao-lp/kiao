import React from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { CommitInput, IconButton, Tooltip, useFileDrop, useFilesDrop } from '@kiao-dashboard-core';
import { dcmsLinkOf, extractName } from 'kiao-worker/utils';
import type { ContextGroup } from '../service/types';
import type { GroupEdit } from '../Hybridflow-ctx';
import { folderLink } from '../flowNodeSettings';
import { GroupValuesEditor } from './GroupValuesEditor';
import styles from '../Hybridflow.module.css';

export const ContextGroupPanel: React.FC<{
    group: ContextGroup;
    label: 'Board' | 'Workflow';
    nameField: React.ReactNode;
    folder?: string;
    save: (edit: GroupEdit) => Promise<boolean>;
    testId: string;
}> = ({ group, label, nameField, folder = '', save, testId }) => {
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
        <div className={`${styles.panel} kiao-compact-form`} data-testid={testId}>
            <div className="kiao-form-stack" role="group" aria-label={`${label} details`}>
                {nameField}
                <Tooltip title={<><strong>Short description</strong>: Describe what this {label.toLowerCase()} is for so an agent can find it.</>} trigger={['hover', 'focus']}>
                    <CommitInput aria-label="Short description" value={group.description ?? ''}
                        placeholder="Short description"
                        onCommit={description => {
                            if (description !== (group.description ?? '')) void save({ description });
                        }} />
                </Tooltip>
                <Tooltip title={<><strong>Folder</strong>: Enter a DCMS path or drop a folder from the File tree.</>} trigger={['hover', 'focus']}>
                    <CommitInput
                        aria-label="Folder"
                        value={folder}
                        placeholder={`${label} folder`}
                        className={folderDrop.dropping ? styles.groupFolderDrop : undefined}
                        onCommit={value => setFolder(folderLink(value) ?? '')}
                        {...folderDrop.dropProps}
                    />
                </Tooltip>
            </div>
            <div className={styles.groupSections}>
                <section className={styles.groupSection} aria-label="Files" {...filesDrop.dropProps}>
                    <div className={[styles.groupFiles, filesDrop.dropping && styles.groupFilesDrop].filter(Boolean).join(' ')}>
                        {group.files?.length ? (
                            <ul>
                                {group.files.map(file => (
                                    <li key={file}>
                                        <Tooltip title={<><strong>File path</strong>: {file}</>} trigger={['hover', 'focus']}>
                                            <span tabIndex={0}>{extractName(file)}</span>
                                        </Tooltip>
                                        <IconButton
                                            danger
                                            label={`Remove ${file}`}
                                            tooltip={<strong>Remove from {label.toLowerCase()}</strong>}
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
        </div>
    );
};
