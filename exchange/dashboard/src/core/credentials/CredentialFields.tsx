import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { Checkbox, Input, theme, type InputProps } from 'antd';
import { BranchesOutlined, CodeOutlined, EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons';
import type { CredentialEntry, CredentialFieldName, CredentialPatch } from 'kiao-worker';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import styles from './CredentialStore.module.css';

export function CredentialHint({ label, help, required, children }: {
    label: string;
    help?: ReactNode;
    required?: boolean;
    children: ReactElement;
}) {
    const { token } = theme.useToken();
    return <Tooltip trigger={['hover', 'focus']} title={<>
        <strong>{label}</strong>{help && <>: {help}</>}
        {required && <> <span aria-hidden="true" style={{ color: token.colorError }}>*</span></>}
    </>}>{children}</Tooltip>;
}

export type FieldErrors = Partial<Record<CredentialFieldName, string>>;

export function CredentialPassword({ label, help, ...props }: InputProps & { label: string; help?: ReactNode }) {
    const [visible, setVisible] = useState(false);
    const hasDraft = !!props.value;
    if (!hasDraft && visible) setVisible(false);
    return <div className={styles.inputRow}>
        <CredentialHint label={label} help={help} required={props.required}>
            <span className={styles.inputTarget}><Input {...props} aria-label={label} type={visible ? 'text' : 'password'} autoComplete="new-password" /></span>
        </CredentialHint>
        <span className={hasDraft ? undefined : styles.emptyReveal}>
            <IconButton tooltip label={visible ? 'Hide entered value' : 'Show entered value'} disabled={!hasDraft || props.disabled}
                icon={visible ? <EyeInvisibleOutlined /> : <EyeOutlined />} onClick={() => setVisible(!visible)} />
        </span>
    </div>;
}

type EditProps = {
    entry: CredentialEntry;
    patch: CredentialPatch;
    update: (change: CredentialPatch) => void;
    disabled: boolean;
};

export function savedValue(entry: CredentialEntry, name: CredentialFieldName) {
    if (name === 'secret' || name === 'connectionName') return '';
    return entry[name] ?? '';
}

export function CredentialFields({ entry, patch, update, disabled, errors, onInvalid }: EditProps & {
    errors: FieldErrors;
    onInvalid: (name: CredentialFieldName, message: string) => void;
}) {
    const id = useId();
    const git = entry.allowGitPush !== undefined;
    const delegated = (patch.allowGitPush ?? entry.allowGitPush) || !!(patch.hostKey ?? entry.hostKey)?.trim();
    const grant = patch.allowSystemScripts && !entry.allowSystemScripts;
    return <div className={`${styles.fields} kiao-compact-form`}>{entry.fields.map(field => {
        const secret = field.name === 'secret';
        const saved = secret && entry.hasSecret;
        const fieldId = id + '-' + field.name;
        const savedId = saved ? fieldId + '-saved' : undefined;
        const errorId = errors[field.name] ? fieldId + '-error' : undefined;
        const required = git && (field.name === 'url' || field.name === 'hostKey')
            ? delegated : !field.optional && (!saved || grant);
        let help: ReactNode;
        if (saved) help = grant ? <>Enter the value again to <strong>grant script access</strong>.</>
            : <>Leave this field blank to <strong>keep the saved value</strong>.</>;
        if (git && field.name === 'url') help = <>Enter the <strong>exact repository</strong>, for example ssh://git@example.com/team/repo.git.</>;
        if (field.name === 'connectionName') help = <>Use this name in the <strong>execution profile</strong>.</>;
        if (entry.connection && field.name === 'url') help = field.readOnly
            ? <>This site is fixed. Use a <strong>new connection</strong> for a different site.</>
            : <>Use HTTPS without a <strong>trailing slash</strong>.</>;
        if (field.name === 'hostKey') help = <>Paste the verified <strong>server public key</strong> on one line, starting with its key type, for example ssh-ed25519. Omit the hostname.</>;
        const props = {
            id: fieldId, name: field.name, required, disabled, readOnly: field.readOnly,
            placeholder: saved ? (grant ? 'Re-enter the saved value' : 'Enter a replacement') : undefined,
            'aria-invalid': errors[field.name] ? true : undefined,
            status: errors[field.name] ? 'error' as const : undefined,
            'aria-describedby': [savedId, errorId].filter(Boolean).join(' ') || undefined,
            value: patch[field.name] ?? savedValue(entry, field.name),
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update({ [field.name]: event.target.value }),
            onInvalid: (event: React.InvalidEvent<HTMLInputElement | HTMLTextAreaElement>) => onInvalid(field.name, event.currentTarget.validationMessage),
            spellCheck: false,
        };
        return <div key={field.name} className={field.multiline ? styles.multiline : styles.field}>
            <div className={styles.fieldHeading}>
                <label htmlFor={fieldId}>{field.label}</label>
                {saved && <span id={savedId} className={styles.saved}>Value saved</span>}
                {secret && entry.test === 'asana-account' &&
                    <a href="https://app.asana.com/0/my-apps" target="_blank" rel="noreferrer">Create a token in Asana</a>}
            </div>
            {secret && !field.multiline ? <CredentialPassword {...props} label={field.label} help={help} size="small" /> :
                <CredentialHint label={field.label} help={help} required={required}>
                    <span className={styles.inputTarget}>
                        {field.multiline ? <Input.TextArea {...props} autoComplete="off" rows={2} />
                            : <Input {...props} size="small" autoComplete="off" type={field.name === 'url' && !git ? 'url' : 'text'} />}
                    </span>
                </CredentialHint>}
            {errorId && <div className={styles.fieldError} id={errorId} role="alert">{errors[field.name]}</div>}
        </div>;
    })}</div>;
}

export function CredentialPermissions({ entry, patch, update, disabled }: EditProps) {
    return <>
        {entry.allowGitPush !== undefined && <CredentialHint label="Allow delegated Git push"
            help={<>Let delegated tasks <strong>push to this repository</strong> with this key.</>}>
            <span className={styles.permission}><Checkbox aria-label="Allow delegated Git push with this key"
                checked={patch.allowGitPush ?? entry.allowGitPush} disabled={disabled}
                onChange={event => update({ allowGitPush: event.target.checked })}><BranchesOutlined aria-hidden /></Checkbox></span>
        </CredentialHint>}
        {entry.allowSystemScripts !== undefined && <CredentialHint label="Allow script access"
            help={<>Let this project’s <strong>Hybridflow scripts</strong> read the saved value. Enter it again when granting access.</>}>
            <span className={styles.permission}><Checkbox aria-label="Allow Hybridflow scripts to read this value"
                checked={patch.allowSystemScripts ?? entry.allowSystemScripts} disabled={disabled}
                onChange={event => update({ allowSystemScripts: event.target.checked })}><CodeOutlined aria-hidden /></Checkbox></span>
        </CredentialHint>}
    </>;
}
