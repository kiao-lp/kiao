import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import { Alert, Button, Form, Modal, Select, Table, Tag } from 'antd';
import { useWorkerClient } from '@kiao-dashboard-core';
import type {
    CardTestCampaign, CardTestCaseComparison, CardTestComparison, CardTestComparisonSelection, CardTestStatistics, CardTestVerdictSource,
} from 'kiao-worker';
import { testProblem } from './CardTestAttemptDetails';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const cost = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
const seconds = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const sources = [
    { value: 'automatic', label: 'Automatic checks', title: '' },
    { value: 'manual', label: 'Manual verdicts', title: '' },
    { value: 'evaluator', label: 'AI evaluator verdicts', title: '' },
];

export function CardTestComparisonDialog({ handle, cardId, campaigns, onClose }: {
    handle: string;
    cardId: string;
    campaigns: CardTestCampaign[];
    onClose: () => void;
}) {
    const client = useWorkerClient();
    const options = campaigns.flatMap(campaign => campaign.variants.map(variant => ({
        value: JSON.stringify({ campaignId: campaign.id, variantId: variant.id } satisfies CardTestComparisonSelection),
        label: [new Date(campaign.startedAt).toLocaleString(), campaign.quickTestId && campaign.tests[0]?.name, variant.label]
            .filter(Boolean).join(' · '),
        title: '',
    })));
    const sameCampaign = campaigns[0]?.variants.length > 1;
    const [baseline, setBaseline] = useState(options[sameCampaign ? 0 : 1]?.value);
    const [candidate, setCandidate] = useState(options[sameCampaign ? 1 : 0]?.value);
    const [source, setSource] = useState<CardTestVerdictSource>('automatic');
    const [comparison, setComparison] = useState<CardTestComparison>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [refresh, setRefresh] = useState(0);
    const progress = campaigns.filter(campaign =>
        [baseline, candidate].some(key => key && (JSON.parse(key) as CardTestComparisonSelection).campaignId === campaign.id),
    ).map(campaign => [campaign.id, campaign.state, campaign.completed].join('/')).join(' ');
    useEffect(() => {
        if (!baseline || !candidate || baseline === candidate) return;
        const request = new AbortController();
        setLoading(true);
        setError('');
        client.compareCardTests(handle, cardId, {
            baseline: JSON.parse(baseline) as CardTestComparisonSelection,
            candidate: JSON.parse(candidate) as CardTestComparisonSelection,
            verdict: source,
        }, request.signal).then(value => {
            if (!request.signal.aborted) setComparison(value);
        }).catch(cause => {
            if (!request.signal.aborted) setError(testProblem(cause));
        }).finally(() => {
            if (!request.signal.aborted) setLoading(false);
        });
        return () => request.abort();
    }, [client, handle, cardId, baseline, candidate, source, refresh, progress]);
    const sameSelection = baseline === candidate;
    return <Modal open title="Compare test results" footer={null} onCancel={onClose} width={820}>
        <Form layout="vertical">
            <Form.Item label="Baseline" htmlFor="test-comparison-baseline">
                <Select id="test-comparison-baseline" options={options} value={baseline} onChange={setBaseline} />
            </Form.Item>
            <Form.Item label="Candidate" htmlFor="test-comparison-candidate">
                <Select id="test-comparison-candidate" options={options} value={candidate} onChange={setCandidate} />
            </Form.Item>
            <Form.Item label="Verdict source" htmlFor="test-comparison-source">
                <Select id="test-comparison-source" options={sources} value={source} onChange={setSource} />
            </Form.Item>
        </Form>
        {sameSelection ? <span>Choose two different configurations.</span> : <>
            {error && <Alert type="error" title={error} action={
                <Button size="small" onClick={() => setRefresh(current => current + 1)}>Retry</Button>
            } />}
            <Table<CardTestCaseComparison> size="small" rowKey="id" pagination={false} loading={loading} scroll={{ x: 600 }}
                dataSource={comparison?.tests ?? []} components={{ body: { wrapper: StripedBody } }} columns={[
                    { title: 'Test', key: 'name', render: (_, row) => <>
                        <strong>{row.name}</strong>
                        {row.regression && <div><Tag color="error">Regression</Tag></div>}
                        {row.caseChanged && <div><Tag color="warning">Case changed</Tag></div>}
                    </> },
                    { title: 'Baseline', key: 'baseline', render: (_, row) => <Statistics value={row.baseline} /> },
                    { title: 'Candidate', key: 'candidate', render: (_, row) => <Statistics value={row.candidate} /> },
                    { title: 'Mean differences', key: 'delta', render: (_, row) => <>
                        <div>Duration {row.durationDeltaMs === undefined ? '—' : signed(row.durationDeltaMs / 1000, seconds) + ' s'}</div>
                        <div>Cost {row.costDeltaUSD === undefined ? '—' : signed(row.costDeltaUSD, cost)}</div>
                    </> },
                ]} />
        </>}
    </Modal>;
}

function StripedBody({ className, ...props }: ComponentPropsWithoutRef<'tbody'>) {
    return <tbody {...props} className={[className, 'kiao-zebra-rows'].filter(Boolean).join(' ')} />;
}

function Statistics({ value }: { value?: CardTestStatistics }) {
    if (!value) return <span>Test absent</span>;
    const { passRate, passed, failed, errors, unreviewed, pending, durationMs, costUSD, distinctOutputs, outputSamples } = value;
    return <div>
        <strong>{passRate === undefined ? 'No verdicts' : percent.format(passRate) + ' passed'}</strong>
        <div>{passed} passed · {failed} failed · {errors} execution {errors === 1 ? 'error' : 'errors'}</div>
        {(unreviewed > 0 || pending > 0) && <div>{[unreviewed > 0 && `${unreviewed} without verdict`, pending > 0 && `${pending} without result`].filter(Boolean).join(' · ')}</div>}
        {outputSamples > 0 && <div>{distinctOutputs} distinct outputs / {outputSamples}</div>}
        {durationMs.samples > 0 && <div>{seconds.format(durationMs.mean / 1000)} s mean · {seconds.format(durationMs.min / 1000)}–{seconds.format(durationMs.max / 1000)} s</div>}
        {costUSD.samples > 0 && <div>{cost.format(costUSD.mean)} mean · {costUSD.samples} reported</div>}
    </div>;
}

function signed(value: number, formatter: Intl.NumberFormat) {
    return (value > 0 ? '+' : '') + formatter.format(value);
}
