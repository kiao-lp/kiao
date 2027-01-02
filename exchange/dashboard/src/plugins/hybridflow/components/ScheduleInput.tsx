import { useEffect, useId, useState } from 'react';
import { Input, Select } from 'antd';
import { CommitInput, Tooltip } from '@kiao-dashboard-core';
import { readDuration, readRecurrence, readSchedule, writeRecurrence, type Frequency, type Recurrence } from '../flowNodeSchedule';
import { hasContextReference } from '../nodeContext';
import { RequiredMark, SCHEDULE_HELP } from './FlowNodeControls';

type ScheduleMode = 'duration' | 'datetime' | 'datetime-reference' | Frequency;
const modes = [
    { value: 'duration', label: 'Fixed duration' },
    { value: 'datetime', label: 'Date time' },
    { value: 'datetime-reference', label: 'Date time from a value' },
    { value: 'daily', label: 'Daily' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'monthly', label: 'Monthly' },
].map(option => ({ ...option, title: '' }));
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    .map(label => ({ label, value: label.slice(0, 3), title: '' }));
const monthDays = Array.from({ length: 31 }, (_, index) => ({
    label: `Day ${index + 1}`, value: String(index + 1), title: '',
}));

interface Props {
    at: string;
    duration?: string;
    disabled?: boolean;
    onChange: (at: string, duration: string) => void;
}

const modeOf = (at: string, duration: string): ScheduleMode =>
    duration ? 'duration' : readRecurrence(at)?.frequency ?? (hasContextReference(at) ? 'datetime-reference' : 'datetime');

export function ScheduleInput({ at, duration = '', disabled, onChange }: Props) {
    const [mode, setMode] = useState(() => modeOf(at, duration));
    const [draft, setDraft] = useState(duration || at);
    const [rule, setRule] = useState(() => readRecurrence(at));
    const errorId = useId();
    useEffect(() => {
        setDraft(duration || at);
        // An empty saved value leaves the user's incomplete selection in the editor.
        if (duration || at) {
            setMode(modeOf(at, duration));
            setRule(readRecurrence(at));
        }
    }, [at, duration]);

    const update = (next: Recurrence | undefined) => {
        setRule(next);
        onChange(next ? writeRecurrence(next) : '', '');
    };
    const changeMode = (next: ScheduleMode) => {
        setMode(next);
        setDraft('');
        if (next === 'daily' || next === 'weekly' || next === 'monthly') {
            update({ frequency: next, day: next === 'weekly' ? 'Mon' : next === 'monthly' ? '1' : '', time: rule?.time ?? '' });
        } else {
            update(undefined);
        }
    };

    const fixed = mode === 'duration';
    const label = fixed ? 'Duration' : 'Scheduled for';
    const parsed = fixed ? readDuration(draft) : hasContextReference(draft) ? readSchedule(draft) : '';
    const invalid = (fixed || mode === 'datetime-reference') && !!draft.trim() && !parsed;
    const weekly = rule?.frequency === 'weekly';
    const dayLabel = weekly ? 'Day of week' : 'Day of month';
    return <div className="kiao-form-stack" role="group" aria-label="Schedule">
        <div className="kiao-form-row">
            <Tooltip title={<><strong>Schedule mode</strong><RequiredMark /></>} trigger={['hover', 'focus']}>
                <Select<ScheduleMode> size="small" style={{ flex: '1 1 9rem', minWidth: 0 }}
                    value={mode} options={modes} popupMatchSelectWidth={false} disabled={disabled}
                    labelRender={({ label }) => <span>{label}</span>}
                    onChange={changeMode} aria-label="Schedule mode" aria-required data-testid="flow-node-schedule-mode" />
            </Tooltip>
            {rule && rule.frequency !== 'daily' && (
                <Tooltip title={<><strong>{dayLabel}</strong>{!weekly && ' · Months without this day are skipped.'}<RequiredMark /></>}
                    trigger={['hover', 'focus']}>
                    <Select key={rule.frequency} size="small" style={{ flex: '1 1 8rem', minWidth: 0 }} aria-label={dayLabel} aria-required
                        options={weekly ? weekdays : monthDays} value={rule.day} disabled={disabled}
                        popupMatchSelectWidth={false} labelRender={({ label }) => <span>{label}</span>}
                        onChange={day => update({ ...rule, day })} />
                </Tooltip>
            )}
            {rule ? (
                <Tooltip title={<><strong>Time</strong> · Uses the <strong>runner’s local time</strong>.<RequiredMark /></>} trigger={['hover', 'focus']}>
                    <Input size="small" type="time" style={{ flex: '1 1 8rem', minWidth: 0 }} value={rule.time}
                        disabled={disabled} required aria-label="Time" data-testid="flow-node-schedule-time"
                        status={rule.time ? undefined : 'warning'} onChange={event => update({ ...rule, time: event.target.value })} />
                </Tooltip>
            ) : mode === 'datetime' ? (
                <Tooltip title={<><strong>Scheduled for</strong> · {SCHEDULE_HELP}<RequiredMark /></>}
                    trigger={['hover', 'focus']}>
                    <Input size="small" type="datetime-local" style={{ flex: '2 1 14rem', minWidth: 0 }} value={at}
                        disabled={disabled} required status={at ? undefined : 'warning'}
                        onChange={event => onChange(event.target.value, '')}
                        aria-label="Scheduled for" data-testid="flow-node-schedule" />
                </Tooltip>
            ) : (
                <Tooltip title={<><strong>{label}</strong> · {fixed ? 'Wait from each play. Enter a duration or value reference.'
                    : 'Enter a value reference for a local date and time.'}<RequiredMark /></>} trigger={['hover', 'focus']}>
                    <CommitInput style={{ flex: '2 1 12rem', minWidth: 0 }} value={draft} disabled={disabled} required
                        placeholder={fixed ? '30s, 15m, 1h30m' : '{{workflow.scheduledAt}}'}
                        status={parsed ? undefined : 'warning'} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
                        onDraftChange={setDraft} onCancel={() => setDraft(duration || at)}
                        onCommit={() => { if (!invalid) onChange(fixed ? '' : parsed, fixed ? parsed : ''); }}
                        blurOnEnter aria-label={label} data-testid={fixed ? 'flow-node-duration' : 'flow-node-schedule'} />
                </Tooltip>
            )}
        </div>
        {invalid && <span role="alert" id={errorId}>{fixed
            ? 'Enter a positive duration such as 15m or a value reference.'
            : 'Enter a date and time reference such as {{workflow.scheduledAt}}.'}</span>}
        {disabled && <span role="status">Stop the Scheduler to change its timing.</span>}
        {!disabled && rule && Number(rule.day) > 28 && <span>Months without day {rule.day} are skipped.</span>}
    </div>;
}
