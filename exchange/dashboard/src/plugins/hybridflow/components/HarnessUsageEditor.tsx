import { useEffect, useId, useState } from 'react';
import { Button, Select } from 'antd';
import { CommitInput, Tooltip } from '@kiao-dashboard-core';
import { useChatUsage } from '../conversations/ChatUsage-ctx';
import { isUsagePercent, isUsageWindow, usageWindowLabel, type HarnessUsageCondition } from '../flowNodeHarnessUsage';
import { useHarnessOptions } from '../useHarnessOptions';
import { RequiredMark } from './FlowNodeControls';

interface Props {
    condition?: HarnessUsageCondition;
    disabled?: boolean;
    onChange: (condition: HarnessUsageCondition) => void;
}

const comparisons = [
    { value: '>=', label: '>=', title: '' },
    { value: '<=', label: '<=', title: '' },
];

export function HarnessUsageEditor({ condition = {}, disabled, onChange }: Props) {
    const { harness, windowMinutes, operator, percent } = condition;
    const { harnesses, loading, loaded, refresh: reloadHarnesses } = useHarnessOptions();
    const available = harnesses.filter(entry => entry.supportsUsage !== false);
    const selected = available.find(entry => entry.value === harness);
    const { usage, loading: reading, error, refresh } = useChatUsage(selected?.value ?? '');
    const limits = [...new Set((usage?.windows ?? []).map(w => w.windowMinutes).filter(isUsageWindow))];
    const missing = !!windowMinutes && !!usage && !limits.includes(windowMinutes);
    const saved = percent === undefined ? '' : String(percent);
    const [draft, setDraft] = useState(saved);
    useEffect(() => setDraft(saved), [saved]);
    const invalid = draft !== '' && !isUsagePercent(Number(draft));
    const errorId = useId();

    return <div className="kiao-form-stack" role="group" aria-label="Harness usage">
        <div className="kiao-form-row">
            <Tooltip title={<><strong>Harness</strong><RequiredMark /></>} trigger={['hover', 'focus']}>
                <Select size="small" style={{ flex: '1 1 8rem', minWidth: 0 }} aria-label="Harness" aria-required
                    placeholder="Harness" value={harness} loading={loading} aria-busy={loading}
                    disabled={disabled || !available.length} popupMatchSelectWidth={false}
                    labelRender={({ label, value }) => <span>{label ?? value}</span>}
                    options={available.map(({ value, label }) => ({ value, label, title: '' }))}
                    onChange={value => {
                        if (value !== harness) onChange({ harness: value, operator, percent });
                    }} />
            </Tooltip>
            <Tooltip title={<><strong>Usage limit</strong><RequiredMark /></>} trigger={['hover', 'focus']}>
                <Select<number> size="small" style={{ flex: '1 1 7rem', minWidth: 0 }} aria-label="Usage limit" aria-required
                    placeholder="Limit" value={windowMinutes} loading={reading} aria-busy={reading}
                    disabled={disabled || !selected} popupMatchSelectWidth={false}
                    notFoundContent={reading ? 'Loading limits…' : 'No limits available'}
                    onOpenChange={open => {
                        // An explicit refresh can cost a Muse turn. Viewing the card must stay free.
                        if (open && !reading) void refresh();
                    }}
                    labelRender={({ value }) => <span>{usageWindowLabel(Number(value))}</span>}
                    options={reading || error ? [] : limits.map(value => ({ value, label: usageWindowLabel(value), title: '' }))}
                    onChange={value => onChange({ ...condition, windowMinutes: value })} />
            </Tooltip>
        </div>
        {!loading && !loaded && <span role="alert">Could not load harnesses.{' '}
            <Button size="small" onClick={reloadHarnesses}>Retry</Button></span>}
        {loaded && !available.length && <span role="status">No available harness reports usage limits.</span>}
        {loaded && available.length > 0 && harness && !selected &&
            <span role="alert">Usage is unavailable for {harness}. Choose another harness.</span>}
        {selected && (error || (usage && (!limits.length || missing))) && <span role="status">
            {error ? 'Could not refresh usage limits.' : !limits.length ? 'This harness reports no limits.'
                : 'The saved limit is unavailable. Choose another limit.'}{' '}
            <Button size="small" loading={reading} onClick={() => void refresh()}>Retry</Button>
        </span>}
        <div className="kiao-form-row">
            <Tooltip title={<><strong>Comparison</strong><RequiredMark /></>} trigger={['hover', 'focus']}>
                <Select<NonNullable<HarnessUsageCondition['operator']>> size="small"
                    style={{ flex: '1 1 8rem', minWidth: 0 }} aria-label="Comparison" aria-required
                    placeholder="Comparison" value={operator} disabled={disabled} options={comparisons}
                    onChange={value => onChange({ ...condition, operator: value })} />
            </Tooltip>
            <Tooltip title={<><strong>Percentage used</strong><RequiredMark /></>} trigger={['hover', 'focus']}>
                <CommitInput style={{ flex: '1 1 7rem', minWidth: 0 }} aria-label="Percentage used" required
                    placeholder="Used" suffix="%" type="number" min={0} max={100} step={1}
                    value={draft} disabled={disabled} status={invalid ? 'error' : undefined}
                    aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
                    onDraftChange={setDraft} onCancel={() => setDraft(saved)} blurOnEnter
                    onCommit={value => {
                        if (invalid) return;
                        const next = value === '' ? undefined : Number(value);
                        if (next !== percent) onChange({ ...condition, percent: next });
                    }} />
            </Tooltip>
        </div>
        {invalid && <span id={errorId} role="alert">
            Enter a whole number from 0 to 100.{percent !== undefined && ` The saved threshold is still ${percent}%.`}
        </span>}
    </div>;
}
