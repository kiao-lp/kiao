import React, { useState } from 'react';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import { useConfirmation } from '../ui-foundation/forms/ConfirmationDialog';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { PlusOutlined, MinusOutlined, RollbackOutlined } from '@ant-design/icons';
import type { GitFile } from 'kiao-worker';

const statuses: Record<string, { label: string; color: string }> = {
    M: { label: 'Modified', color: 'yellow' },
    A: { label: 'Added', color: 'green' },
    D: { label: 'Deleted', color: 'red' },
    R: { label: 'Renamed', color: 'blue' },
    C: { label: 'Copied', color: 'blue' },
    T: { label: 'File type changed', color: 'yellow' },
    U: { label: 'Untracked', color: 'green' },
};

/** One file entry in the staged/changed lists, with stage/unstage/discard actions. */
export const GitFileRow: React.FC<{
    file: GitFile;
    staged: boolean;
    disabled: boolean;
    onOpen: (path: string) => void;
    onStage: (path: string) => void;
    onUnstage: (path: string) => void;
    onRevert: (path: string) => void;
}> = ({ file, staged, disabled, onOpen, onStage, onUnstage, onRevert }) => {
    const confirm = useConfirmation();
    const [statusTapped, setStatusTapped] = useState(false);
    const slash = file.path.lastIndexOf('/');
    const name = slash >= 0 ? file.path.slice(slash + 1) : file.path;
    const dir = slash >= 0 ? file.path.slice(0, slash) : '';
    const code = (staged ? file.index : file.worktree)?.trim() || 'M';
    const letter = file.conflicted ? 'C' : file.untracked ? 'U' : code;
    const status = file.conflicted
        ? { label: 'Merge conflict', color: 'red' }
        : statuses[letter] ?? { label: 'Unknown Git status', color: 'grey' };

    return (
        <div className={`git-file-row${code === 'D' ? ' git-file-deleted' : ''}`}>
            <button
                type="button"
                className="git-file-open"
                aria-label={`Open diff for ${file.path}`}
                title={file.path}
                onClick={() => onOpen(file.path)}
            >
                <span className="git-file-name">{name}</span>
                {dir && <span className="git-file-dir">{dir}</span>}
            </button>
            <span className="git-file-actions">
                {staged ? (
                    <IconButton
                        label="Unstage changes"
                        icon={<MinusOutlined />}
                        tooltip
                        disabled={disabled}
                        onClick={() => onUnstage(file.path)}
                    />
                ) : (
                    <>
                        <IconButton
                            label="Discard changes"
                            icon={<RollbackOutlined />}
                            tooltip
                            disabled={disabled}
                            onClick={() => confirm({
                                title: 'Discard changes?',
                                description: <>Discard changes to <strong>{file.path}</strong>. This cannot be undone.</>,
                                confirmText: 'Discard',
                                onConfirm: () => onRevert(file.path),
                            })}
                        />
                        <IconButton
                            label="Stage changes"
                            icon={<PlusOutlined />}
                            tooltip
                            disabled={disabled}
                            onClick={() => onStage(file.path)}
                        />
                    </>
                )}
            </span>
            {/* A tap can emit focus and hover events before click. Use click alone for that gesture. */}
            <Tooltip title={<strong>{status.label}</strong>} trigger={statusTapped ? 'click' : ['hover', 'focus', 'click']}>
                <button
                    type="button"
                    className="git-file-badge"
                    aria-label={status.label}
                    onPointerDown={event => setStatusTapped(event.pointerType === 'touch')}
                    onBlur={() => setStatusTapped(false)}
                >
                    <span style={{ background: `var(--color-${status.color}-bg)` }}>{letter}</span>
                </button>
            </Tooltip>
        </div>
    );
};
