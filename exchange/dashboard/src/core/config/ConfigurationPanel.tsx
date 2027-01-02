import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, Select } from 'antd';
import { useRefreshFileList } from '../files/core/CurrentFileList-ctx';
import { useWorkerClient } from '../files/service/ui';
import { saveOnKeyDown } from '../hotkeys/saveOnKeyDown';
import { InProgressFeedback } from '../ui-foundation/feedback/InProgressFeedback';
import { message } from '../ui-foundation/feedback/message';
import { LanguageFlag } from '../ui-foundation/language/LanguageFlag';
import { useVoiceInput } from '../ui-foundation/voice-input/VoiceInputContext';
import { loadTaskDescriptionFooter, TASK_DESCRIPTION_FOOTER_PATH } from './userConfiguration';

const voiceLanguages = [
    { value: 'en-US', name: 'English (US)' },
    { value: 'fr-FR', name: 'French' },
    { value: 'de-DE', name: 'German' },
    { value: 'zh-CN', name: 'Chinese' },
].map(({ value, name }) => ({ value, label: <><LanguageFlag lang={value} decorative /> {name}</> }));

export const ConfigurationPanel: React.FC = () => {
    const { language, setLanguage } = useVoiceInput();
    const languageId = useId();

    return (
        <div className="kiao-compact-form">
            <div className="kiao-form-stack">
                <div className="kiao-form-row">
                    <label htmlFor={languageId}>Dictation language</label>
                    <Select<string> id={languageId} size="small" virtual={false} value={language} options={voiceLanguages}
                        onChange={setLanguage} style={{ minWidth: 120, maxWidth: '100%' }} />
                </div>
                <TaskDescriptionFooterForm />
            </div>
        </div>
    );
};

const TaskDescriptionFooterForm: React.FC = () => {
    const client = useWorkerClient();
    const refreshFiles = useRefreshFileList();
    const fieldId = useId();
    const [savedFooter, setSavedFooter] = useState<string>();
    const [draft, setDraft] = useState('');
    const [readError, setReadError] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [saving, setSaving] = useState(false);
    const pendingSave = useRef(false);

    useEffect(() => {
        let current = true;
        loadTaskDescriptionFooter(client).then(footer => {
            if (!current) return;
            setSavedFooter(footer);
            setDraft(footer);
        }, cause => {
            if (!current) return;
            console.error('Could not load the task description footer', cause);
            setReadError(true);
        });
        return () => { current = false; };
    }, [client, loadAttempt]);

    const save = async () => {
        if (savedFooter === undefined || draft === savedFooter || pendingSave.current) return;
        pendingSave.current = true;
        setSaving(true);
        setSaveError(false);
        try {
            await client.update(TASK_DESCRIPTION_FOOTER_PATH, draft);
            setSavedFooter(draft);
            void refreshFiles();
            message.success('Configuration saved.');
        } catch (cause) {
            console.error('Could not save the task description footer', cause);
            setSaveError(true);
        } finally {
            pendingSave.current = false;
            setSaving(false);
        }
    };

    if (readError) return <Alert type="error" showIcon title="Could not load the task description footer."
        action={<Button size="small" onClick={() => {
            setReadError(false);
            setLoadAttempt(attempt => attempt + 1);
        }}>Try again</Button>} />;
    if (savedFooter === undefined) return <InProgressFeedback label="Loading configuration…" />;

    const helpId = `${fieldId}-help`;
    const errorId = `${fieldId}-error`;
    return (
        <form onSubmit={event => {
            event.preventDefault();
            void save();
        }} onKeyDown={event => saveOnKeyDown(event, () => { void save(); })}>
            <div className="kiao-form-stack">
                <label htmlFor={fieldId} style={{ paddingInlineEnd: 32 }}>Task description footer</label>
                <Input.TextArea
                    id={fieldId}
                    className="kiao-form-autosize"
                    aria-describedby={saveError ? `${helpId} ${errorId}` : helpId}
                    autoSize={{ minRows: 3, maxRows: 16 }}
                    value={draft}
                    readOnly={saving}
                    onChange={event => setDraft(event.target.value)}
                />
                <span id={helpId}>Hybridflow adds this Markdown after two blank lines in the description of new AI and Human tasks created on a board.</span>
                {saveError && <Alert id={errorId} type="error" showIcon title="Could not save the task description footer. Try again." />}
                <div className="kiao-form-row">
                    <Button size="small" type="primary" htmlType="submit"
                        aria-label="Save" aria-busy={saving} loading={saving} disabled={saving || draft === savedFooter}>
                        Save
                    </Button>
                </div>
            </div>
        </form>
    );
};
