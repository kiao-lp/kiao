import React, { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Modal } from 'antd';
import { AsyncList, message, Tooltip } from '@kiao-dashboard-core';
import type { HarnessOptionsEntry, HarnessProfileOffer } from 'kiao-worker';
import { effortsForSelection, type AgentSelection } from '../../flowNodeSettings';
import type { AgentDto } from '../types';
import styles from './AgentMatrixDialog.module.css';

export interface AgentChoice extends AgentSelection {
    agent: string;
    harness: string;
}

interface Column {
    harness: HarnessOptionsEntry;
    label: string;
    model?: string;
    profile?: HarnessProfileOffer;
    efforts: { value?: string; label: string }[];
}

const columnKey = (column: Column): string =>
    JSON.stringify([column.harness.value, column.profile?.id, column.model]);

const harnessLabel = (harness: HarnessOptionsEntry): string => harness.value === 'claude' ? 'Claude Code' : harness.label;

const shortEffort = new Map([['minimal', 'Min'], ['medium', 'Med']]);

const columnOf = (harness: HarnessOptionsEntry, model?: string, profile?: HarnessProfileOffer): Column => {
    const label = profile ? `Pi / ${profile.name}`
        : [harnessLabel(harness), model].filter(Boolean).join(' / ');
    const efforts = profile && profile.status !== 'ready' ? [] : effortsForSelection(harness, profile?.id, model);
    // A harness without an effort catalogue can still resolve its own default.
    return { harness, model, profile, label, efforts: efforts.length ? efforts : [{ label: 'Default' }] };
};

const columnsOf = (harnesses: HarnessOptionsEntry[]): Column[] => harnesses.flatMap(harness => {
    if (harness.value === 'pi') {
        return (harness.profiles ?? []).map(profile => columnOf(harness, undefined, profile));
    }
    const { activeModels: active, defaultModel } = harness;
    if (!active) return [columnOf(harness, defaultModel)];
    const models = defaultModel && active.includes(defaultModel)
        ? [defaultModel, ...active.filter(model => model !== defaultModel)]
        : active;
    return models.map(model => columnOf(harness, model));
});

const choiceOf = (row: AgentDto, column: Column, effort?: string): AgentChoice => ({
    agent: row.id, harness: column.harness.value, profileId: column.profile?.id, model: column.model, effort,
});

interface Props {
    title: string;
    executionControl?: (busy: boolean) => React.ReactNode;
    children?: (busy: boolean) => React.ReactNode;
    confirmLabel?: string;
    confirmDisabled?: boolean;
    pendingLabel?: string;
    initial?: AgentSelection;
    allowDraft?: boolean;
    requireCommit?: boolean;
    agents: AgentDto[];
    agentsLoading?: boolean;
    error?: string | null;
    harnesses: HarnessOptionsEntry[];
    harnessesLoading?: boolean;
    onCancel: () => void;
    onConfirm: (choice: AgentChoice, useDraft: boolean) => void | Promise<void>;
}

export const AgentMatrixDialog: React.FC<Props> = ({
    title, executionControl, children, confirmLabel, confirmDisabled, pendingLabel = 'Applying agent selection…', initial, allowDraft, requireCommit, agents, agentsLoading, error,
    harnesses, harnessesLoading, onCancel, onConfirm,
}) => {
    const [selection, setSelection] = useState(initial);
    const [useDraft, setUseDraft] = useState(false);
    const [busy, setBusy] = useState(false);
    const submitting = useRef(false);
    const published = agents.filter(agent => !agent.archived && agent.published && (!requireCommit || agent.published.commit));
    const superseded = new Set(published.flatMap(agent => agent.published?.supersedes ?? []));
    const rows = (useDraft ? agents.filter(agent => !agent.path) : published).filter(agent => !agent.archived && !superseded.has(agent.id));
    const columns = columnsOf(harnesses);
    const hasOptions = rows.length > 0 && columns.length > 0;
    const loading = agentsLoading || harnessesLoading;
    const definition = (row: AgentDto) => useDraft ? row : row.published;
    const availability = (row: AgentDto, { harness, profile }: Column) => {
        const config = definition(row);
        if (config && !config.harnesses.includes(harness.value)) return 'unsupported';
        if (!config || (useDraft && row.draftError) || (profile && profile.status !== 'ready')) return 'unavailable';
        return 'ready';
    };
    const supportedHarnesses = new Set(rows.flatMap(row => definition(row)?.harnesses ?? []));
    const unsupportedHarnesses = [...new Set(columns
        .filter(({ harness }) => !supportedHarnesses.has(harness.value))
        .map(({ harness }) => harnessLabel(harness)))];
    const selectedRow = rows.find(row => row.id === selection?.agent);
    const model = selection?.model || columns.find(column => column.harness.value === selection?.harness)?.model;
    const selectedColumn = selectedRow && columns.find(column =>
        column.harness.value === selection?.harness && column.profile?.id === selection.profileId &&
        (!column.model || column.model === model),
    );
    const selected = selectedRow && selectedColumn && availability(selectedRow, selectedColumn) === 'ready' &&
        selectedColumn.efforts.some(option => option.value === selection?.effort)
        ? choiceOf(selectedRow, selectedColumn, selection?.effort) : undefined;

    const submit = async (choice: AgentChoice) => {
        if (submitting.current) return;
        submitting.current = true;
        setBusy(true);
        try {
            await onConfirm(choice, useDraft);
        } catch (cause) {
            message.error(cause instanceof Error ? cause.message : String(cause));
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    };

    const renderCell = (row: AgentDto, column: Column) => {
        const status = availability(row, column);
        if (status === 'unsupported') return <span className={styles.unavailable}>Unsupported</span>;
        if (status === 'unavailable') return <span className={styles.unavailable} aria-label="Unavailable">—</span>;
        const target = `${definition(row)?.name || row.name} · ${column.label}`;
        return <div className={styles.efforts}>
            {column.efforts.map(({ value, label }) => {
                const pressed = !!selected && selectedRow === row && selectedColumn === column && selected.effort === value;
                const applying = busy && pressed && !confirmLabel;
                return (
                    <Tooltip key={value ?? ''} trigger={['hover', 'focus']}
                        title={<><strong>{label} reasoning effort</strong><br />{target}</>}>
                        <Button size="small" type={pressed ? 'primary' : 'default'}
                            aria-label={`${target} · ${label} effort`} aria-pressed={pressed}
                            disabled={busy} loading={applying} aria-busy={applying}
                            onClick={() => {
                                const choice = choiceOf(row, column, value);
                                setSelection(choice);
                                if (!confirmLabel) void submit(choice);
                            }}>
                            <span className={styles.level}>{shortEffort.get(value ?? '') ?? label}</span>
                        </Button>
                    </Tooltip>
                );
            })}
        </div>;
    };

    const execution = executionControl?.(busy);

    return (
        <Modal open title={title} width="fit-content"
            okText={confirmLabel} confirmLoading={busy}
            okButtonProps={{ disabled: busy || !selected || loading || confirmDisabled, 'aria-label': confirmLabel, 'aria-busy': busy }}
            cancelButtonProps={{ disabled: busy }} closable={!busy}
            footer={confirmLabel ? undefined : null}
            onCancel={() => { if (!submitting.current) onCancel(); }}
            onOk={() => { if (selected && !loading && !confirmDisabled) void submit(selected); }}>
            {allowDraft && agents.some(agent => !agent.archived && !agent.path) ? (
                <div className="kiao-compact-form">
                    <div className={`kiao-form-row ${styles.draftControls}`}>
                        {execution}
                        <Checkbox checked={useDraft} disabled={busy}
                            onChange={event => setUseDraft(event.target.checked)}>Use local draft</Checkbox>
                    </div>
                </div>
            ) : execution}
            {children?.(busy)}
            {hasOptions && error && <Alert type="error" showIcon title={error} />}
            {hasOptions && !loading && !error && unsupportedHarnesses.length > 0 && (
                <Alert type="info" showIcon className={styles.compatibility}
                    title={`No ${useDraft ? 'local draft' : 'published agent'} in this list supports ${unsupportedHarnesses.join(', ')}.`}
                    description={<>In <strong>Tools → Agentic resources</strong>, add the harness under <strong>Supported harnesses</strong>
                        {useDraft ? '.' : ', then publish the agent.'}</>} />
            )}
            <AsyncList loading={loading} loadingLabel="Loading agent and model options" error={!hasOptions && error}
                empty={!rows.length
                    ? (useDraft ? 'Create or import an agent in Agents.' : 'Publish an agent in Agents.')
                    : !columns.length && 'Enable a harness with active models or configure a Pi profile on this worker.'}>
                <div className={styles.scroll} tabIndex={0} aria-label="Agent and harness matrix">
                    <table className={styles.matrix} aria-label="Reasoning effort by agent and model"
                        onFocus={({ target }) => {
                            // Tab can land on a partially visible button behind a sticky heading.
                            if (target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                        }}>
                        <thead>
                            <tr>
                                <th scope="col">Agent<span className={styles.hint} aria-hidden="true">Choose effort</span></th>
                                {columns.map(column => (
                                    <th key={columnKey(column)} scope="col">
                                        <span className={styles.modelLabel}>{column.label}</span>
                                        {column.profile && column.profile.status !== 'ready' &&
                                            <Tooltip trigger={['hover', 'focus']} title={column.profile.message &&
                                                <><strong>Unavailable profile</strong><br />{column.profile.message}</>}>
                                                <span tabIndex={column.profile.message ? 0 : undefined} className={styles.unavailable}>Unavailable</span>
                                            </Tooltip>}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.id}>
                                    <th scope="row">{definition(row)?.name || row.name}</th>
                                    {columns.map(column => <td key={columnKey(column)}>{renderCell(row, column)}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </AsyncList>
            {busy && <div role="status" className={styles.status}>{pendingLabel}</div>}
        </Modal>
    );
};
