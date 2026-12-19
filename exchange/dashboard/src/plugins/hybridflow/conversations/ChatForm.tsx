import React, { useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { SendOutlined } from '@ant-design/icons';
import { CardListItem } from '@kiao-dashboard-core';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import { ValueEditor, type ValueMode } from '../components/ValueEditor';
import { formContract, initialFormValue } from '../components/value-form/validation';
import styles from './ChatForm.module.css';

interface Props {
    message: string;
    schema: JsonSchema;
    uiSchema?: Record<string, unknown>;
    initialValue?: unknown;
    sending?: 'submit' | 'dismiss';
    error?: string;
    connected: boolean;
    onSubmit: (value: unknown) => void;
    onDismiss: () => void;
}

export default function ChatForm({ message, schema, uiSchema, initialValue, sending, error, connected, onSubmit, onDismiss }: Props) {
    const [expanded, setExpanded] = useState(true);
    const [draft, setDraft] = useState(() => JSON.stringify(initialValue, null, 2) ?? '');
    const [problem, setProblem] = useState('');
    const mode = useRef<ValueMode>('form');
    const contract = formContract(schema);
    const disabled = !connected || !!sending;
    const presentation = useMemo(() => typeof schema === 'object' && schema?.type === 'object' && !schema.title
        ? { 'ui:title': '', ...uiSchema } : uiSchema, [schema, uiSchema]);

    function submit() {
        if (!contract || disabled) return;
        let value: unknown;
        try {
            value = !draft.trim() && mode.current === 'form' ? initialFormValue(contract) : JSON.parse(draft);
        } catch {
            setProblem('Finish the answer in the JSON view before sending it.');
            return;
        }
        const issue = contract.validate(value, uiSchema).errors[0];
        if (value === undefined || issue) {
            setProblem(issue?.message || 'Choose an answer before sending it.');
            return;
        }
        setProblem('');
        onSubmit(value);
    }

    return <CardListItem name="Your answer" expanded={expanded} onToggle={() => setExpanded(open => !open)} keepMounted>
        <div role="group" aria-label={message} className="kiao-compact-form">
            <div className="kiao-form-stack">
                <div className={styles.editor} inert={!!sending}>
                    <ValueEditor typed label="Answer" jsonLabel="Answer JSON" schema={schema} uiSchema={presentation}
                        value={draft} showErrors={!!problem} onModeChange={next => { mode.current = next; }}
                        onChange={next => { setDraft(next); setProblem(''); }} />
                </div>
                {(problem || error) && <div role="alert" className={styles.error}>{problem || error}</div>}
                {!connected && <div role="status">Waiting for the connection to send your answer.</div>}
                <div className={'kiao-form-row ' + styles.actions}>
                    <Button size="small" disabled={disabled} loading={sending === 'dismiss'} onClick={onDismiss}>
                        {sending === 'dismiss' ? 'Dismissing…' : 'Dismiss'}
                    </Button>
                    <Button type="primary" size="small" icon={<SendOutlined aria-hidden />} disabled={disabled || !contract || schema === false}
                        loading={sending === 'submit'} onClick={submit}>
                        {sending === 'submit' ? 'Sending…' : 'Send answer'}
                    </Button>
                </div>
            </div>
        </div>
    </CardListItem>;
}
