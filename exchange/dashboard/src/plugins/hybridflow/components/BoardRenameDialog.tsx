import React, { useId, useRef, useState } from 'react';
import { Alert, Checkbox, Input, Modal, type InputRef } from 'antd';
import { boardSlugOf, validBoardSlug } from '../boardSlug';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { useHybridflow } from '../Hybridflow-ctx';
import type { BoardSummary } from '../service';

export const BoardRenameDialog: React.FC<{ board: BoardSummary; onClose: () => void }> = ({ board, onClose }) => {
    const { client, reload } = useBoardsCatalog();
    const { updateBoardSummary } = useHybridflow();
    const nameInput = useRef<InputRef>(null);
    const submitting = useRef(false);
    const formId = useId();
    const nameId = useId();
    const slugId = useId();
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

    return (
        <Modal open centered title={`Rename “${board.name}”`} okText="Rename"
            confirmLoading={pending} closable={!pending} keyboard={!pending} mask={{ closable: !pending }}
            okButtonProps={{
                htmlType: 'submit', form: formId, disabled: pending || !client || !name || badSlug,
                'aria-label': 'Rename', 'aria-busy': pending,
            }}
            cancelButtonProps={{ disabled: pending }}
            onCancel={() => { if (!submitting.current) onClose(); }}
            afterOpenChange={visible => {
                if (visible) nameInput.current?.focus({ cursor: 'all', preventScroll: true });
            }}>
            <form id={formId} style={{ display: 'grid', gap: 8 }} onSubmit={event => { event.preventDefault(); void submit(); }}>
                <label htmlFor={nameId}>Board name</label>
                <Input ref={nameInput} id={nameId} value={draft} readOnly={pending}
                    onChange={event => { setDraft(event.target.value); setError(undefined); }} />
                <label htmlFor={slugId}>Board ID</label>
                <Input id={slugId} value={automatic ? slug : manualSlug} readOnly={automatic || pending}
                    aria-invalid={showFormat || undefined} aria-describedby={showFormat ? formatId : undefined}
                    onChange={event => { setManualSlug(event.target.value); setError(undefined); }} />
                <Checkbox checked={automatic} disabled={pending}
                    onChange={event => { setAutomatic(event.target.checked); setError(undefined); }}>
                    Generate ID from name
                </Checkbox>
                {showFormat && <Alert id={formatId} type="error" title="Use up to 63 lowercase letters and digits separated by hyphens." />}
                {error !== undefined && <Alert type="error" showIcon title={error} />}
            </form>
        </Modal>
    );
};
