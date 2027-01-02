import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Alert, Button, Modal } from 'antd';

interface ConfirmationOptions {
    title: string;
    description?: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
    width?: number;
    confirmDisabled?: boolean;
    onConfirm: () => void | Promise<unknown>;
    secondaryAction?: {
        label: string;
        danger?: boolean;
        disabled?: boolean;
        onConfirm: ConfirmationOptions['onConfirm'];
    };
}

interface ConfirmationDialogProps extends ConfirmationOptions {
    open: boolean;
    onCancel: () => void;
    afterClose?: () => void;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
    title, description, confirmText = 'Delete', cancelText = 'Cancel', danger = true, width, confirmDisabled, secondaryAction,
    open, onConfirm, onCancel, afterClose,
}) => {
    // The footer can still receive clicks during the closing animation.
    const visible = useRef(open);
    visible.current = open;
    const submitting = useRef(false);
    const cancelButton = useRef<React.ElementRef<typeof Button>>(null);
    const [pending, setPending] = useState<'primary' | 'secondary' | null>(null);
    const [error, setError] = useState<string>();

    const submit = async (button: NonNullable<typeof pending>, action: ConfirmationOptions['onConfirm']) => {
        if (!visible.current || submitting.current) return;
        submitting.current = true;
        setPending(button);
        setError(undefined);
        try {
            await action();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            submitting.current = false;
            setPending(null);
        }
    };

    const cancel = () => {
        if (!visible.current || submitting.current) return;
        visible.current = false;
        setError(undefined);
        onCancel();
    };

    return (
        <Modal
            open={open}
            title={title}
            width={width}
            centered
            destroyOnHidden
            closable={false}
            mask={{ closable: false }}
            keyboard={!pending}
            onCancel={cancel}
            afterOpenChange={visible => { if (visible) cancelButton.current?.focus(); }}
            afterClose={afterClose}
            footer={<>
                <Button ref={cancelButton} disabled={!!pending} onClick={cancel}>{cancelText}</Button>
                {secondaryAction && (
                    <Button danger={secondaryAction.danger} disabled={!!pending || secondaryAction.disabled}
                        loading={pending === 'secondary'} onClick={() => submit('secondary', secondaryAction.onConfirm)}>
                        {secondaryAction.label}
                    </Button>
                )}
                <Button type="primary" danger={danger} loading={pending === 'primary'}
                    disabled={!!pending || confirmDisabled} onClick={() => submit('primary', onConfirm)}>
                    {confirmText}
                </Button>
            </>}
        >
            {description}
            {error !== undefined && <Alert type="error" showIcon title={error} />}
        </Modal>
    );
};

type Confirm = (options: ConfirmationOptions) => void;

const ConfirmationContext = createContext<Confirm | null>(null);

export const ConfirmationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [requests, setRequests] = useState<ConfirmationOptions[]>([]);
    const [closing, setClosing] = useState(false);
    const confirm = useCallback<Confirm>(options => {
        setRequests(current => [...current, options]);
    }, []);
    const request = requests[0];
    const secondaryAction = request?.secondaryAction;
    const closeAfter = (action: ConfirmationOptions['onConfirm']) => async () => {
        await action();
        setClosing(true);
    };

    return (
        <ConfirmationContext.Provider value={confirm}>
            {children}
            {request && (
                <ConfirmationDialog
                    {...request}
                    open={!closing}
                    onConfirm={closeAfter(request.onConfirm)}
                    secondaryAction={secondaryAction && { ...secondaryAction, onConfirm: closeAfter(secondaryAction.onConfirm) }}
                    onCancel={() => setClosing(true)}
                    afterClose={() => {
                        setRequests(current => current.slice(1));
                        setClosing(false);
                    }}
                />
            )}
        </ConfirmationContext.Provider>
    );
};

export const useConfirmation = (): Confirm => {
    const confirm = useContext(ConfirmationContext);
    if (!confirm) throw new Error('useConfirmation requires a ConfirmationProvider');
    return confirm;
};
