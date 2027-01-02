import React, { useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Spin } from 'antd';
import { LinkOutlined, LoginOutlined } from '@ant-design/icons';
import type { HarnessAuthStatus } from 'kiao-worker';
import { CopyTextButton } from '../ui-foundation/clipboard/CopyButton';
import { message } from '../ui-foundation/feedback/message';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { CredentialHint } from './CredentialFields';
import { useWorkerClient } from '../files/service/ui';

/** `starting` and `submitting` are the two waits; `code` is the one the user drives, with the CLI. */
type Step = 'idle' | 'starting' | 'code' | 'submitting' | 'failed';

/** Signs the server-side Claude CLI in from the browser, so a signed-out host does not require a shell. */
export const ChatLoginPanel: React.FC<{
    status: HarnessAuthStatus | null;
    standalone?: boolean;
    showBanner?: boolean;
    disabled?: boolean;
    label?: string;
    onSignedIn?: () => void;
}> = ({ status, onSignedIn, standalone, showBanner = true, disabled, label = 'Sign in to Claude Code' }) => {
    const workerClient = useWorkerClient();
    const [step, setStep] = useState<Step>('idle');
    const [url, setUrl] = useState('');
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const attempt = useRef(0);

    const start = async () => {
        const current = ++attempt.current;
        setStep('starting');
        setError('');
        setUrl('');
        setCode('');
        try {
            const result = await workerClient.startHarnessLogin();
            if (attempt.current !== current) return;
            if (!result.ok || !result.url) {
                setError(result.message || 'The service returned no sign-in link.');
                setStep('failed');
                return;
            }
            setUrl(result.url);
            setStep('code');
        } catch (e) {
            if (attempt.current !== current) return;
            setError(e instanceof Error ? e.message : String(e));
            setStep('failed');
        }
    };

    const submit = async () => {
        const value = code.trim();
        if (!value || step !== 'code') return;
        setStep('submitting');
        setError('');
        try {
            const result = await workerClient.submitHarnessLoginCode(value);
            if (!result.ok) {
                setError(result.message || 'The code was refused.');
                setStep('failed');
                return;
            }
            message.success(result.message || 'Signed in.');
            close(false);
            onSignedIn?.();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setStep('failed');
        }
    };


    const close = (abandon = true) => {
        if (abandon && step === 'submitting') return;
        attempt.current++;
        if (abandon && step !== 'idle') {
            workerClient.cancelHarnessLogin().catch(() => undefined);
        }
        setStep('idle');
        setUrl('');
        setCode('');
        setError('');
    };

    if (!standalone && (!status || status.loggedIn)) return null;

    return (
        <>
            {standalone ? <IconButton label={label} tooltip icon={<LoginOutlined />} disabled={disabled} onClick={start} /> : showBanner && <div className="chat-login-banner">
                <span className="chat-login-text">Claude Code is signed out on the server.</span>
                {status?.loginEnabled ? (
                    <Button size="small" type="primary" icon={<LoginOutlined />} disabled={disabled} onClick={start}>
                        Sign in
                    </Button>
                ) : (
                    <span className="chat-login-hint">
                        Run <code>claude auth login</code> on the host.
                    </span>
                )}
            </div>}

            <Modal
                title="Sign in to Claude Code"
                open={step !== 'idle'}
                onCancel={() => close()}
                closable={step !== 'submitting'}
                mask={{ closable: false }}
                footer={footerFor(step, { close, start, submit, canSubmit: !!code.trim() })}
            >
                {step === 'starting' && (
                    <div className="chat-login-waiting">
                        <Spin size="small" /> <span>Asking the CLI for a sign-in link…</span>
                    </div>
                )}

                {(step === 'code' || step === 'submitting') && (
                    <div className="chat-login-steps kiao-compact-form">
                        <ol>
                            <li>Open the authorisation page and approve the request.</li>
                            <li>Copy the code it shows, and paste it below.</li>
                        </ol>
                        <div className="chat-login-link-row">
                            <Button
                                type="primary"
                                icon={<LinkOutlined />}
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                            >
                                Open the authorisation page
                            </Button>
                            <CopyTextButton tooltip text={url} label="Copy the sign-in link" size="middle" type="default"
                                successMessage="Link copied" errorMessage="Could not copy the link" />
                        </div>
                        <CredentialHint label="Authorisation code" required><span><Input
                            aria-label="Authorisation code" required autoComplete="off"
                            size="small"
                            value={code}
                            onChange={e => setCode(e.target.value)}
                            onPressEnter={submit}
                            placeholder="Paste the code here"
                            disabled={step === 'submitting'}
                            autoFocus
                        /></span></CredentialHint>
                        {step === 'submitting' && (
                            <div className="chat-login-waiting">
                                <Spin size="small" /> <span>Exchanging the code…</span>
                            </div>
                        )}
                    </div>
                )}

                {step === 'failed' && (
                    <Alert
                        type="error"
                        showIcon
                        title="Sign-in failed"
                        description={error || 'The CLI refused the sign-in.'}
                    />
                )}
            </Modal>
        </>
    );
};

/** The dialog's buttons: one action per step, so there is never a live button that cannot work. */
const footerFor = (
    step: Step,
    actions: { close: () => void; start: () => void; submit: () => void; canSubmit: boolean },
): React.ReactNode => {
    const cancel = <Button key="cancel" onClick={() => actions.close()} disabled={step === 'submitting'}>Cancel</Button>;
    switch (step) {
        case 'failed':
            return [cancel, <Button key="retry" type="primary" onClick={actions.start}>Start again</Button>];
        case 'code':
        case 'submitting':
            return [
                cancel,
                <Button
                    key="submit"
                    type="primary"
                    onClick={actions.submit}
                    loading={step === 'submitting'}
                    disabled={!actions.canSubmit || step === 'submitting'}
                >
                    Validate
                </Button>,
            ];
        default:
            return [cancel];
    }
};
