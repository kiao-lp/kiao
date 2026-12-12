import React, { useEffect, useId, useRef, useState } from 'react';
import { Modal, type InputRef } from 'antd';
import { FileSearchInput } from './FileSearchInput';
import { useFileSearchContext } from '../core/FileSearch-ctx';

export const FileSearchDialog: React.FC<{
    open: boolean;
    onOpen: () => void;
    onClose: () => void;
}> = ({ open, onOpen, onClose }) => {
    const { search, clearSearch, cancelSearch, searchError, searchResults, isSearching } = useFileSearchContext();
    const input = useRef<InputRef>(null);
    const formId = useId();
    const [query, setQuery] = useState('');
    const showingResults = searchResults !== null;

    // The results can close while the modal is hidden.
    useEffect(() => {
        if (!showingResults) setQuery('');
    }, [showingResults]);

    useEffect(() => {
        const findFiles = (event: KeyboardEvent) => {
            if (event.key.toLowerCase() !== 'f' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
            if (!open && event.target instanceof Element && event.target.closest('.ant-modal-wrap')) return;
            // Replace browser Find even when an editor or other field has focus.
            event.preventDefault();
            event.stopPropagation();
            if (open) input.current?.focus({ cursor: 'all' });
            else onOpen();
        };
        document.addEventListener('keydown', findFiles, { capture: true });
        return () => document.removeEventListener('keydown', findFiles, { capture: true });
    }, [open, onOpen]);

    const changeQuery = (value: string) => {
        setQuery(value);
        if (!value.trim()) clearSearch();
    };

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (isSearching) return;
        if (!query.trim()) clearSearch();
        else if (await search(query)) onClose();
    };

    return (
        <Modal
            open={open}
            centered
            destroyOnHidden
            closable={false}
            title="Search files"
            width={480}
            okText="Search"
            confirmLoading={isSearching}
            okButtonProps={{ htmlType: 'submit', form: formId, 'aria-busy': isSearching }}
            onCancel={() => {
                cancelSearch();
                onClose();
            }}
            afterOpenChange={visible => { if (visible) input.current?.focus({ preventScroll: true }); }}
        >
            <form id={formId} className="kiao-compact-form" onSubmit={submit}>
                <FileSearchInput
                    query={query}
                    onChange={changeQuery}
                    inputRef={input}
                    busy={isSearching}
                    error={searchError}
                />
            </form>
        </Modal>
    );
};
