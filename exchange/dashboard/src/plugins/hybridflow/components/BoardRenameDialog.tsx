import React, { useId, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, theme, type InputRef } from 'antd';
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { IconButton, Tooltip } from '@kiao-dashboard-core';
import { boardSlugOf, validBoardSlug } from '../boardSlug';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { useHybridflow } from '../Hybridflow-ctx';
import type { BoardSummary } from '../service';
import styles from '../Hybridflow.module.css';

export const BoardRenameDialog: React.FC<{ board: BoardSummary; inline?: boolean; onClose: () => void }> = ({ board, inline, onClose }) => {
    const { client, reload } = useBoardsCatalog();
    const { updateBoardSummary } = useHybridflow();
    const nameInput = useRef<InputRef>(null);
    const submitting = useRef(false);
    const formId = useId();
    const { token } = theme.useToken();
    const required = <> <span aria-hidden style={{ color: token.colorError }}>*</span></>;
    const formatId = useId();
    const [draft, setDraft] = useState(board.name);
    const [manualSlug, setManualSlug] = useState(board.slug);
    const [automatic, setAutomatic] = useState(true);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string>();

    const name = draft.trim();
    const slug = automatic ? (name ? boardSlugOf(name) : '') : manualSlug.trim();
    const badSlug = slug !== board.slug && !validBoardSlug(slug);
    const showFormat = !automatic && slug !== '' && badSlug;
    async function submit() {
        if (!client || !name || badSlug || submitting.current) return;
        const patch = {
            name: name === board.name ? undefined : name,
            slug: slug === board.slug ? undefined : slug,
        };
        if (patch.name === undefined && patch.slug === undefined) {
            onClose();
            return;
        }
        submitting.current = true;
        setPending(true);
        setError(undefined);
        try {
            const saved = await client.patchBoard(board.id, patch, board.revision);
            updateBoardSummary(saved);
            reload();
            onClose();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            reload();
        } finally {
            submitting.current = false;
            setPending(false);
        }
    }

    const disabled = pending || !client || !name || badSlug;
    const form = (
        <form id={formId} aria-label="Rename board" className={inline ? styles.inlineRename : undefined} style={{ display: 'grid', gap: 4 }} onKeyDown={event => {
                if (inline && event.key === 'Escape' && !submitting.current) { event.stopPropagation(); onClose(); }
            }} onSubmit={event => { event.preventDefault(); void submit(); }}>
            <Tooltip title={<><strong>Board name</strong>{required}</>} trigger={['hover', 'focus']}>
                <Input autoFocus={inline} ref={nameInput} size="small" aria-label="Board name" placeholder="Board name" required value={draft} readOnly={pending}
                    onChange={event => { setDraft(event.target.value); setError(undefined); }} />
            </Tooltip>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Tooltip title={<><strong>Board ID</strong>: This ID appears in the board address.{required}</>} trigger={['hover', 'focus']}>
                    <Input size="small" aria-label="Board ID" placeholder="Board ID" required value={automatic ? slug : manualSlug} readOnly={automatic || pending}
                        aria-invalid={showFormat || undefined} aria-describedby={showFormat ? formatId : undefined}
                        onChange={event => { setManualSlug(event.target.value); setError(undefined); }} />
                </Tooltip>
                <Tooltip title={<><strong>Generate ID from name</strong>: Clear to edit the board address yourself.</>} trigger={['hover', 'focus']}>
                    <span><Checkbox aria-label="Generate ID from name" checked={automatic} disabled={pending}
                        onChange={event => { setAutomatic(event.target.checked); setError(undefined); }} /></span>
                </Tooltip>
            </div>
            {showFormat && <Alert id={formatId} type="error" title="Use up to 63 lowercase letters and digits separated by hyphens." />}
            {error !== undefined && <Alert type="error" showIcon title={error} />}
            {inline && <div className={styles.renameActions}>
                <Tooltip title={<strong>Save board name</strong>} trigger={['hover', 'focus']}>
                    <Button size="small" type="text" htmlType="submit" aria-label="Save board name" disabled={disabled}
                        loading={pending} icon={<CheckOutlined />} />
                </Tooltip>
                <IconButton label="Cancel" tooltip icon={<CloseOutlined />} disabled={pending} onClick={onClose} />
            </div>}
        </form>
    );
    if (inline) return form;
    return (
        <Modal open centered title={`Rename “${board.name}”`} okText="Rename"
            confirmLoading={pending} closable={!pending} keyboard={!pending} mask={{ closable: !pending }}
            okButtonProps={{
                htmlType: 'submit', form: formId, disabled,
                'aria-label': 'Rename', 'aria-busy': pending,
            }}
            cancelButtonProps={{ disabled: pending }}
            onCancel={() => { if (!submitting.current) onClose(); }}
            afterOpenChange={visible => {
                if (visible) nameInput.current?.focus({ cursor: 'all', preventScroll: true });
            }}>
            {form}
        </Modal>
    );
};
