import React, { useEffect, useId, useState } from 'react';
import { ColorPicker, Input, theme } from 'antd';
import {
    AsyncList, CentralPanelControls, CommitInput, IconButton, ReorderableList, Tooltip, useConfirmation,
} from '@kiao-dashboard-core';
import { DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useTags, type TagRenameError } from './Tags-ctx';
import { normalizeLabel, paintOf, TAG_PALETTE, Tag } from './tagsFile';
import styles from './Tags.module.css';

export const RENAME_HELP = 'The old name stays on documents and cards.';

const PRESETS = [{ label: 'Palette', colors: [...TAG_PALETTE] }];
const RENAME_ERRORS: Record<TagRenameError, string> = {
    empty: 'Enter a tag name.',
    duplicate: 'A tag with this name already exists.',
    missing: 'This tag is no longer in the catalogue.',
};
const CATALOGUE_ERRORS = {
    read: { title: 'Could not load tags', description: 'Try again to read the catalogue.' },
    write: { title: 'Could not save tags', description: 'Your changes are still in Dashboard. Try again to save them.' },
};

const TagFields: React.FC<{
    tag: Tag;
    onRename: (label: string) => TagRenameError | undefined;
    onRecolor: (color: string) => void;
    onRemove: () => void;
}> = ({ tag, onRename, onRecolor, onRemove }) => {
    const confirm = useConfirmation();
    const { token } = theme.useToken();
    const errorId = useId();
    const [draft, setDraft] = useState<string>();
    const [error, setError] = useState<TagRenameError>();
    const [colourOpen, setColourOpen] = useState(false);
    const colour = paintOf(tag.color).fill;

    const resetDraft = () => {
        setDraft(undefined);
        setError(undefined);
    };

    return (
        <>
            <Tooltip
                title={<><strong>Rename tag</strong>{': '}{RENAME_HELP} It <strong>appears in grey</strong>.
                    {' '}<span aria-hidden="true" style={{ color: token.colorError }}>*</span></>}
                trigger={['hover', 'focus']}
            >
                <CommitInput
                    className={styles.rowLabel}
                    value={draft ?? tag.label}
                    required
                    aria-label={`Name of ${tag.label}`}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    status={error ? 'error' : undefined}
                    data-testid="tag-label"
                    onDraftChange={value => {
                        setDraft(value);
                        setError(undefined);
                    }}
                    onCancel={resetDraft}
                    onCommit={value => {
                        const problem = onRename(value);
                        if (problem) setError(problem);
                        else resetDraft();
                    }}
                />
            </Tooltip>
            <ColorPicker
                size="small"
                disabledAlpha
                value={colour}
                presets={PRESETS}
                onOpenChange={setColourOpen}
                onChangeComplete={color => onRecolor(color.toHexString())}
            >
                <IconButton
                    type="default"
                    label={`Colour of ${tag.label}`}
                    tooltip={<><strong>Tag colour</strong>{': '}Current colour <strong>{colour}</strong>.</>}
                    icon={<span className={styles.colourSwatch} style={{ background: colour }} aria-hidden="true" />}
                    aria-expanded={colourOpen}
                    data-testid="tag-color"
                />
            </ColorPicker>
            <IconButton
                label={`Delete ${tag.label}`}
                tooltip={<strong>Delete tag</strong>}
                danger
                icon={<DeleteOutlined aria-hidden="true" />}
                data-testid="delete-tag"
                onClick={() => confirm({
                    title: `Delete tag “${tag.label}”?`,
                    description: 'The cards carrying the word keep it, and lose its colour.',
                    onConfirm: onRemove,
                })}
            />
            {error && <div id={errorId} role="alert" className={styles.nameError} style={{ color: token.colorErrorText }}>
                {RENAME_ERRORS[error]}
            </div>}
        </>
    );
};

export const TagsPanel: React.FC = () => {
    const { tags, loading, loaded, error, add, rename, recolor, remove, move, ensureLoaded, reload } = useTags();
    const [typed, setTyped] = useState('');
    const wanted = normalizeLabel(typed);
    const problem = error && CATALOGUE_ERRORS[error];

    useEffect(() => { ensureLoaded(); }, [ensureLoaded]);

    const addTyped = () => {
        if (!loaded || !wanted) return;
        add(wanted);
        setTyped('');
    };

    return (
        <div className={`kiao-compact-form ${styles.panel}`} data-testid="tags-panel">
            <CentralPanelControls caption="Tags">
                <IconButton
                    label="Refresh tags"
                    tooltip={<strong>{loading ? 'Refreshing tags' : 'Refresh tags'}</strong>}
                    icon={<ReloadOutlined aria-hidden="true" />}
                    loading={loading}
                    aria-disabled={loading}
                    aria-busy={loading}
                    onClick={reload}
                />
            </CentralPanelControls>
            <div className={`kiao-form-row ${styles.header}`}>
                <Tooltip title={<strong>New tag</strong>} trigger={['hover', 'focus']}>
                    <Input
                        size="small"
                        className={styles.newTag}
                        value={typed}
                        placeholder="New tag"
                        aria-label="New tag"
                        data-testid="new-tag"
                        onChange={event => setTyped(event.target.value)}
                        onPressEnter={addTyped}
                    />
                </Tooltip>
                <IconButton label="Add tag" tooltip type="primary" icon={<PlusOutlined aria-hidden="true" />} data-testid="add-tag"
                    disabled={!loaded || !wanted} onClick={addTyped} />
            </div>
            {problem && <AsyncList error={problem.description} errorTitle={problem.title} onRetry={reload} retrying={loading} />}
            {!problem && <AsyncList loading={loading && !loaded} loadingLabel="Loading tags"
                empty={loaded && !tags.length && 'No tags yet.'} />}
            <ReorderableList
                items={tags}
                itemKey={tag => tag.label.toLowerCase()}
                onMove={move}
                className={styles.list}
                rowProps={{ className: styles.row, 'data-testid': 'tag-row' }}
                handleLabel={tag => `Move ${tag.label}`}
            >
                {(tag, _, handle) => <>
                    {handle}
                    <TagFields
                        tag={tag}
                        onRename={label => rename(tag.label, label)}
                        onRecolor={color => recolor(tag.label, color)}
                        onRemove={() => remove(tag.label)}
                    />
                </>}
            </ReorderableList>
        </div>
    );
};
