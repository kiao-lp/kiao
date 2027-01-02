import { useEffect, useState } from 'react';
import { Alert, Button, Tag } from 'antd';
import { DeleteOutlined, EditOutlined, PlayCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { CardList, CardListItem, IconButton, useConfirmation, useWorkerClient } from '@kiao-dashboard-core';
import type { CardTestDefinition, CardTestView } from 'kiao-worker';
import type { FlowNode } from '../boardContent';
import { useHybridflow } from '../Hybridflow-ctx';
import { CardTestEditor } from './CardTestEditor';
import { CardTestCampaignDialog } from './CardTestCampaignDialog';
import { CardTestHistoryPanel } from './CardTestHistoryPanel';
import { TestAttemptDetails, TestDefinition, attemptLabels, profileName, testProblem } from './CardTestAttemptDetails';
import styles from '../Hybridflow.module.css';

type EditTest = { test?: CardTestDefinition };
const noTests: CardTestDefinition[] = [];

export function FlowNodeTests({ handle, node }: { handle: string; node: FlowNode }) {
    const { editFlowNode } = useHybridflow();
    const confirm = useConfirmation();
    const [editing, setEditing] = useState<EditTest>();
    const [launchingCampaign, setLaunchingCampaign] = useState(false);
    const [activeCampaign, setActiveCampaign] = useState(false);
    const [startedCampaign, setStartedCampaign] = useState<string>();
    const [historyRefresh, setHistoryRefresh] = useState(0);
    const refreshHistory = () => setHistoryRefresh(value => value + 1);
    const tests = node.tests ?? noTests;
    function remove(test: CardTestDefinition) {
        confirm({
            title: `Delete “${test.name}”?`, description: 'This deletes the test and its single-run history. Saved campaigns remain in History.',
            confirmText: 'Delete test', danger: true,
            onConfirm: async () => {
                if (await editFlowNode(node.id, { tests: tests.filter(item => item.id !== test.id) })) refreshHistory();
            },
        });
    }
    return <div className={`${styles.resultView} kiao-form-stack`}>
        <div className="kiao-form-row">
            <IconButton label="Add test" tooltip icon={<PlusOutlined />} onClick={() => setEditing({})} />
            {tests.length === 0 && <span>No tests yet.</span>}
            {tests.length > 0 && <Button size="small" icon={<PlayCircleOutlined />} disabled={activeCampaign}
                onClick={() => setLaunchingCampaign(true)}>Run campaign</Button>}
        </div>
        {tests.length > 0 && <CardList label="Card tests">
            {tests.map(test => <CardTestRow key={test.id} test={test} node={node} handle={handle}
                onEdit={() => setEditing({ test })} onDelete={() => remove(test)} onStarted={refreshHistory} campaignRunning={activeCampaign} />)}
        </CardList>}
        <CardTestHistoryPanel handle={handle} cardId={node.id} refresh={historyRefresh} startedCampaign={startedCampaign}
            onRunningChange={setActiveCampaign} />
        {launchingCampaign && <CardTestCampaignDialog handle={handle} node={node} onClose={() => setLaunchingCampaign(false)}
            onStart={campaign => { setStartedCampaign(campaign.id); refreshHistory(); setLaunchingCampaign(false); }} />}
        {editing && <CardTestEditor node={node} test={editing.test} onClose={() => setEditing(undefined)}
            onSave={definition => editFlowNode(node.id, {
                tests: editing.test ? tests.map(test => test.id === definition.id ? definition : test) : [...tests, definition],
            })} />}
    </div>;
}

function CardTestRow({ test, node, handle, onEdit, onDelete, onStarted, campaignRunning }: {
    test: CardTestDefinition;
    node: FlowNode;
    handle: string;
    onEdit: () => void;
    onDelete: () => void;
    onStarted: () => void;
    campaignRunning: boolean;
}) {
    const client = useWorkerClient();
    const { waitForBoardWrites } = useHybridflow();
    const [expanded, setExpanded] = useState(false);
    const [view, setView] = useState<CardTestView>();
    const [launching, setLaunching] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [runError, setRunError] = useState('');
    const [refresh, setRefresh] = useState(0);
    const profile = test.containerProfile ?? node.containerProfile ?? '';
    const activeProfile = [profileName(profile), !profile && node.settings.profileId].filter(Boolean).join(' · ');
    const attempt = view?.attempt;
    const running = attempt?.state === 'running';
    const hasAttempt = !!attempt;
    useEffect(() => {
        if (!expanded && !hasAttempt) return;
        const request = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        async function read() {
            let delay = 12000;
            try {
                const latest = await client.getCardTest(handle, node.id, test.id, request.signal);
                if (request.signal.aborted) return;
                setView(latest);
                setLoadError('');
                if (latest.attempt?.state === 'running') delay = 900;
            } catch (cause) {
                if (!request.signal.aborted) setLoadError(testProblem(cause));
            }
            if (!request.signal.aborted) timer = setTimeout(() => void read(), delay);
        }
        void read();
        return () => {
            request.abort();
            clearTimeout(timer);
        };
    }, [client, expanded, handle, hasAttempt, node.id, node.revision, refresh, running, test.id]);

    async function run() {
        setExpanded(true);
        setLaunching(true);
        setRunError('');
        try {
            if (!await waitForBoardWrites()) throw new Error('The card could not be saved. Check your edits and try again.');
            const attempt = await client.runCardTest(handle, node.id, test.id, profile);
            setView({ definition: test, attempt, containerProfile: profile, stale: false });
            setRefresh(value => value + 1);
            onStarted();
        } catch (cause) {
            setRunError(testProblem(cause));
        } finally {
            setLaunching(false);
        }
    }
    return <CardListItem name={test.name} expanded={expanded} onToggle={() => setExpanded(!expanded)}
        status={view?.stale ? <Tag color="warning">Out of date</Tag> : attempt && attemptLabels[attempt.state]}
        metadata={<span>Runs on {activeProfile}</span>}
        actions={<IconButton label={`Run test ${test.name}`}
            tooltip={<><strong>Run test</strong>: Uses <strong>{activeProfile}</strong> and can make external changes.</>}
            loading={launching || running} disabled={launching || running || campaignRunning} icon={<PlayCircleOutlined />}
            onClick={() => void run()} />}
        menuItems={[
            { key: 'edit', label: 'Edit test', icon: <EditOutlined />, onClick: onEdit },
            { key: 'delete', label: 'Delete test', icon: <DeleteOutlined />, danger: true, disabled: launching || running, onClick: onDelete },
        ]}>
        <div className="kiao-list-item-groups">
            <div className="kiao-form-stack">
                {test.description && <span>{test.description}</span>}
                <TestDefinition test={test} />
            </div>
            <div className="kiao-form-stack" aria-live="polite">
                {runError && <Alert type="error" title={runError} />}
                {loadError && <Alert type="error" title={loadError} action={
                    <Button size="small" onClick={() => setRefresh(value => value + 1)}>Retry</Button>
                } />}
                {!view && !loadError && <span>Loading test result…</span>}
                {view && !attempt && <span>No attempt yet.</span>}
                {attempt && <TestAttemptDetails key={attempt.id} attempt={attempt} latest
                    onReview={async (verdict, note) => {
                        const reviewed = await client.reviewCardTest(handle, node.id, test.id, attempt.id, verdict, note);
                        setView(held => held?.attempt?.id === reviewed.id ? { ...held, attempt: reviewed } : held);
                    }} />}
            </div>
        </div>
    </CardListItem>;
}
