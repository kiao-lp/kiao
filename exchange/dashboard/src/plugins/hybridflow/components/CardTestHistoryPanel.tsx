import { useCallback, useEffect, useState } from 'react';
import { Alert, Button } from 'antd';
import { BarChartOutlined } from '@ant-design/icons';
import { CardList, CardListItem, useWorkerClient } from '@kiao-dashboard-core';
import type { CardTestAttemptSummary, CardTestCampaign, CardTestCampaignDetail, CardTestHistory } from 'kiao-worker';
import { TestAttemptDetails, attemptLabels, testProblem } from './CardTestAttemptDetails';
import { CardTestComparisonDialog } from './CardTestComparisonDialog';

interface Target {
    handle: string;
    cardId: string;
}

const historyDelay = 12000;
const activeDelay = 1000;
const historyPause = (page: CardTestHistory) =>
    page.campaigns.some(campaign => campaign.state === 'running') ? activeDelay : historyDelay;
const campaignPause = (detail: CardTestCampaignDetail) => detail.state === 'running' ? activeDelay : undefined;

export function CardTestHistoryPanel({ handle, cardId, refresh, startedCampaign, onRunningChange }: Target & {
    refresh: number;
    startedCampaign?: string;
    onRunningChange: (running: boolean) => void;
}) {
    const client = useWorkerClient();
    const read = useCallback((signal: AbortSignal) => client.getCardTestHistory(handle, cardId, undefined, signal), [client, handle, cardId, refresh]);
    const { value: firstPage, error, retry } = useTestRead(read, historyPause);
    const [older, setOlder] = useState<CardTestCampaign[]>([]);
    const [cursor, setCursor] = useState<number | null>();
    const [olderError, setOlderError] = useState('');
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [comparing, setComparing] = useState(false);
    const campaigns = [...(firstPage?.campaigns ?? []),
        ...older.filter(campaign => !firstPage?.campaigns.some(item => item.id === campaign.id))];
    const next = cursor === undefined ? firstPage?.nextBefore : cursor;
    const running = campaigns.some(campaign => !campaign.quickTestId && campaign.state === 'running');
    const canCompare = campaigns.reduce((count, entry) => count + entry.variants.length, 0) >= 2;
    useEffect(() => { onRunningChange(running); }, [onRunningChange, running]);

    async function loadOlder(before: number) {
        setLoadingOlder(true);
        setOlderError('');
        try {
            const page = await client.getCardTestHistory(handle, cardId, before);
            setOlder(held => [...held, ...page.campaigns.filter(campaign => !held.some(item => item.id === campaign.id))]);
            setCursor(page.nextBefore ?? null);
        } catch (cause) {
            setOlderError(testProblem(cause));
        } finally {
            setLoadingOlder(false);
        }
    }

    return <section className="kiao-form-stack" aria-label="Test history">
        <div className="kiao-form-row">
            <strong>History</strong>
            {canCompare && <Button size="small" icon={<BarChartOutlined />} onClick={() => setComparing(true)}>Compare</Button>}
        </div>
        {error && <ReadError error={error} retry={retry} />}
        {!firstPage && !error && <span>Loading test history…</span>}
        {firstPage && campaigns.length === 0 && <span>No attempts yet.</span>}
        {campaigns.length > 0 && <CardList label="Test campaigns">
            {campaigns.map(campaign => <CampaignRow key={campaign.id} handle={handle} cardId={cardId} campaign={campaign}
                initiallyOpen={campaign.id === startedCampaign} />)}
        </CardList>}
        {olderError && <Alert type="error" title={olderError} />}
        {next && <div><Button size="small" loading={loadingOlder} onClick={() => void loadOlder(next)}>Load older runs</Button></div>}
        {comparing && <CardTestComparisonDialog handle={handle} cardId={cardId} campaigns={campaigns} onClose={() => setComparing(false)} />}
    </section>;
}

function CampaignRow({ handle, cardId, campaign, initiallyOpen }: Target & { campaign: CardTestCampaign; initiallyOpen: boolean }) {
    const [expanded, setExpanded] = useState(initiallyOpen);
    const name = campaign.quickTestId ? campaign.tests[0]?.name ?? 'Single test' : 'Campaign';
    const count = `${campaign.completed}/${campaign.total} ${campaign.total === 1 ? 'attempt' : 'attempts'}`;
    const state = { running: 'Running', complete: 'Complete', interrupted: 'Interrupted' }[campaign.state];
    return <CardListItem name={`${name} · ${new Date(campaign.startedAt).toLocaleString()}`}
        expanded={expanded} onToggle={() => setExpanded(!expanded)} status={state} metadata={count}>
        {expanded && <CampaignAttempts handle={handle} cardId={cardId} campaign={campaign} />}
    </CardListItem>;
}

function CampaignAttempts({ handle, cardId, campaign }: Target & { campaign: CardTestCampaign }) {
    const client = useWorkerClient();
    const read = useCallback((signal: AbortSignal) => client.getCardTestCampaign(handle, cardId, campaign.id, signal),
        [client, handle, cardId, campaign.id, campaign.state, campaign.completed]);
    const { value: detail, error, retry } = useTestRead(read, campaignPause);
    return <div className="kiao-form-stack">
        {error && <ReadError error={error} retry={retry} />}
        {!detail && !error && <span>Loading attempts…</span>}
        {detail && detail.attempts.length === 0 && <span>{detail.state === 'running' ? 'Waiting for the first attempt…' : 'No attempts were recorded.'}</span>}
        {detail && detail.attempts.length > 0 && <CardList label="Attempts">
            {detail.attempts.map(attempt => <AttemptRow key={attempt.id} handle={handle} cardId={cardId} attempt={attempt} detail={detail} />)}
        </CardList>}
    </div>;
}

function AttemptRow({ handle, cardId, attempt, detail }: Target & { attempt: CardTestAttemptSummary; detail: CardTestCampaignDetail }) {
    const [expanded, setExpanded] = useState(false);
    const test = detail.tests.find(item => item.id === attempt.testId);
    const variant = detail.variants.find(item => item.id === attempt.variantId);
    const metadata = [
        attempt.durationMs !== undefined && `${(attempt.durationMs / 1000).toFixed(2)} s`,
        attempt.costUSD !== undefined && `USD ${attempt.costUSD}`,
    ].filter(Boolean).join(' · ');
    return <CardListItem name={`${test?.name ?? 'Test'} · ${variant?.label ?? 'Configuration'} · ${attempt.repetition}`}
        expanded={expanded} onToggle={() => setExpanded(!expanded)} status={attemptLabels[attempt.state]} metadata={metadata}>
        {expanded && <HistoricalAttempt handle={handle} cardId={cardId} attempt={attempt} />}
    </CardListItem>;
}

function HistoricalAttempt({ handle, cardId, attempt }: Target & { attempt: CardTestAttemptSummary }) {
    const client = useWorkerClient();
    const read = useCallback((signal: AbortSignal) => client.getCardTestAttempt(handle, cardId, attempt.id, signal),
        [client, handle, cardId, attempt.id, attempt.state, attempt.evaluationState, attempt.manualVerdict]);
    const { value, error, retry } = useTestRead(read);
    return <div className="kiao-form-stack">
        {error && <ReadError error={error} retry={retry} />}
        {!value && !error && <span>Loading evidence…</span>}
        {value && <TestAttemptDetails attempt={value} onReview={async (verdict, note) => {
            await client.reviewCardTest(handle, cardId, attempt.testId, attempt.id, verdict, note);
            retry();
        }} />}
    </div>;
}

function ReadError({ error, retry }: { error: string; retry: () => void }) {
    return <Alert type="error" title={error} action={<Button size="small" onClick={retry}>Retry</Button>} />;
}

function useTestRead<T>(read: (signal: AbortSignal) => Promise<T>, pause?: (value: T) => number | undefined) {
    const [value, setValue] = useState<T>();
    const [error, setError] = useState('');
    const [refresh, setRefresh] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function load() {
            try {
                const data = await read(controller.signal);
                if (controller.signal.aborted) return;
                setValue(data);
                setError('');
                const delay = pause?.(data);
                if (delay !== undefined) timer = setTimeout(() => void load(), delay);
            } catch (cause) {
                if (!controller.signal.aborted) {
                    setError(testProblem(cause));
                    if (pause) timer = setTimeout(() => void load(), historyDelay);
                }
            }
        }
        void load();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [read, refresh, pause]);
    return { value, error, retry: () => setRefresh(current => current + 1) };
}
