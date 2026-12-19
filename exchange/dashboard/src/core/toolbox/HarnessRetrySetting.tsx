import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox } from 'antd';
import { useWorkerClient } from '../files/service/ui';
import { InProgressFeedback } from '../ui-foundation/feedback/InProgressFeedback';
import { ProfileControl } from './ProfileControl';
import styles from './HarnessProfiles.module.css';

const label = 'Retry stalled turns';

export function HarnessRetrySetting({ harness }: { harness: string }) {
    const client = useWorkerClient();
    const [enabled, setEnabled] = useState<boolean>();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [reload, setReload] = useState(0);

    useEffect(() => {
        let current = true;
        client.getHarnessRetryPreferences(harness)
            .then(prefs => { if (current) setEnabled(prefs.retryStalledTurns); })
            .catch(() => { if (current) setError('Could not load the retry setting.'); });
        return () => { current = false; };
    }, [client, harness, reload]);

    const save = async (next: boolean) => {
        if (saving) return;
        setSaving(true);
        setError('');
        try {
            await client.putHarnessRetryPreferences(harness, { retryStalledTurns: next });
            setEnabled(next);
        } catch {
            setError('Could not save the retry setting. Check the current setting and try again.');
        } finally {
            setSaving(false);
        }
    };

    return <div className={`${styles.row} ${styles.retrySetting}`}>
        {enabled === undefined
            ? !error && <InProgressFeedback label="Loading retry setting…" />
            : <ProfileControl label={label} help={<>
                Resume once after <strong>8 minutes without activity</strong>. Waiting for your input pauses the timer.
                If the turn stalls again, board tasks can continue in <strong>one fork</strong>.
            </>}>
                <Checkbox aria-label={label} checked={enabled} disabled={saving} aria-busy={saving}
                    onChange={event => void save(event.target.checked)}>{label}</Checkbox>
            </ProfileControl>}
        {saving && <InProgressFeedback label="Saving retry setting…" />}
        {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={() => {
            setEnabled(undefined);
            setError('');
            setReload(value => value + 1);
        }}>Reload setting</Button>} />}
    </div>;
}
