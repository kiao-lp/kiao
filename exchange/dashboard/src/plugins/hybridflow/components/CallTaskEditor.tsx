import { useEffect, useId, useReducer, useState } from 'react';
import { Button, Checkbox, Select } from 'antd';
import { FieldTimeOutlined } from '@ant-design/icons';
import { Tooltip } from '@kiao-dashboard-core';
import type { CallOptions } from '../flowNodeCall';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { useHybridflow } from '../Hybridflow-ctx';
import { isStartEvent } from '../flowNodeType';
import { useHybridflowClient } from '../service/HybridflowClient-ctx';
import type { StartEvent } from '../service/types';
import { RequiredMark } from './FlowNodeControls';

const values = [
    { value: 'none', label: 'No value', title: '' },
    { value: 'description', label: 'Task description', title: '' },
    { value: 'input', label: 'Predecessor output', title: '' },
];

function useStartEvents() {
    const client = useHybridflowClient();
    const { board, content } = useHybridflow();
    const { catalog, subscribe } = useBoardsCatalog();
    useEffect(subscribe, [subscribe]);
    const [version, reload] = useReducer(n => n + 1, 0);
    const [events, setEvents] = useState<StartEvent[]>([]);
    const [loading, setLoading] = useState(!!client);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (!client) return;
        const controller = new AbortController();
        setLoading(true);
        client.startEvents(controller.signal).then(list => {
            if (controller.signal.aborted) return;
            setEvents(list);
            setFailed(false);
            setLoading(false);
        }, () => {
            if (controller.signal.aborted) return;
            setFailed(true);
            setLoading(false);
        });
        return () => controller.abort();
    }, [client, version]);

    // Prefer the open board, including new or renamed events still being saved.
    const choices = new Map<string, { value: string; label: string; disabled: boolean; title: string }>();
    const add = (id: string, boardName: string, name: string, ready: boolean, enabled?: boolean) => {
        const disabled = ready && !enabled;
        const label = boardName + ' / ' + (name || (ready ? 'Kiao Ready' : 'Start')) + (disabled ? ' (disabled)' : '');
        choices.set(id, { value: id, label, disabled, title: '' });
    };
    for (const node of content?.flowNodes ?? []) {
        if (!node.archived && isStartEvent(node.type)) {
            add(node.id, board?.name || 'This board', node.title, node.type === 'kiao-ready', node.enabled);
        }
    }
    const boardNames = new Map(catalog?.boards.map(b => [b.slug, b.name]));
    for (const event of events) {
        if (event.board !== board?.slug && !choices.has(event.id)) {
            add(event.id, boardNames.get(event.board) ?? event.board, event.name, event.type === 'kiao-ready', event.enabled);
        }
    }
    const options = [...choices.values()];
    const labels = new Set<string>();
    const duplicates = new Set<string>();
    for (const { label } of options) {
        if (labels.has(label)) duplicates.add(label);
        labels.add(label);
    }
    for (const option of options) {
        if (duplicates.has(option.label)) option.label += ' · ' + option.value.slice(0, 8);
    }
    return { options, loading, failed, reload, connected: !!client };
}

interface Props {
    options?: CallOptions;
    disabled: boolean;
    onChange: (options: CallOptions) => void;
}

export function CallTaskEditor({ options = {}, disabled, onChange }: Props) {
    const { startId, value = 'none', wait = false } = options;
    const { options: events, loading, failed, reload, connected } = useStartEvents();
    const messageId = useId();
    const selected = events.find(event => event.value === startId);
    const unavailable = !!startId && !loading && !failed && (!selected || selected.disabled);
    const problem = failed ? 'Could not load start events from other boards.'
        : unavailable ? 'The selected event is unavailable. Choose an active start event.'
        : !loading && !events.length ? 'Add a Start event to a board to call it here.' : '';
    return <div className="kiao-form-stack" role="group" aria-label="Call settings">
        <Tooltip title={<><strong>Start event</strong>{selected && <><br />{selected.label}</>}<RequiredMark /></>}
            trigger={['hover', 'focus']}>
            <Select size="small" aria-label="Start event" aria-required aria-busy={loading}
                aria-invalid={unavailable} aria-describedby={problem ? messageId : undefined}
                placeholder="Start event" value={startId} disabled={disabled} loading={loading}
                style={{ width: '100%' }} popupMatchSelectWidth={false} showSearch={{ optionFilterProp: 'label' }}
                status={unavailable || failed ? 'error' : undefined} options={events}
                labelRender={() => selected?.label ?? (loading ? 'Loading start event…' : 'Unavailable start event')}
                notFoundContent={loading ? 'Loading start events…' : 'No matching start events'}
                onOpenChange={open => { if (open && !loading) reload(); }}
                onChange={startId => onChange({ ...options, startId })} />
        </Tooltip>
        {problem && <span id={messageId} role={failed || unavailable ? 'alert' : 'status'}>
            {problem}{' '}{connected && <Button size="small" loading={loading} onClick={reload}>Retry</Button>}
        </span>}
        <div className="kiao-form-row">
            <Tooltip title={<><strong>Value to pass</strong><br />The start event sends this value to its successor.</>}
                trigger={['hover', 'focus']}>
                <Select<NonNullable<CallOptions['value']>> size="small" aria-label="Value to pass"
                    style={{ flex: '1 1 10rem', minWidth: 0 }} disabled={disabled} popupMatchSelectWidth={false}
                    value={value} options={values} onChange={value => onChange({ ...options, value })} />
            </Tooltip>
            <Tooltip title={<><strong>Wait for the called chain</strong><br />Clear to continue immediately after the start event.</>}
                trigger={['hover', 'focus']}>
                <Checkbox aria-label="Wait for the called chain" checked={wait} disabled={disabled}
                    onChange={event => onChange({ ...options, wait: event.target.checked })}>
                    <FieldTimeOutlined aria-hidden="true" />
                </Checkbox>
            </Tooltip>
        </div>
    </div>;
}
