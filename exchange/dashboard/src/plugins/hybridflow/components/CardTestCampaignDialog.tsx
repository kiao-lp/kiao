import { useEffect, useState } from 'react';
import { Alert, Form, InputNumber, Modal, Select } from 'antd';
import { useWorkerClient } from '@kiao-dashboard-core';
import type { CardTestCampaign, CardTestEvaluator } from 'kiao-worker';
import type { FlowNode } from '../boardContent';
import { useHybridflow } from '../Hybridflow-ctx';
import { useAgents } from '../Agents-ctx';
import { useResourceClient } from '../agentic-resources/Client-ctx';
import type { AgentVersionDto } from '../agentic-resources/types';
import { useHarnessOptions } from '../useHarnessOptions';
import { testProblem } from './CardTestAttemptDetails';

interface CampaignFields {
    testIds: string[];
    repetitions: number;
    models?: string[];
    commits?: string[];
    evaluator?: string;
}

export function CardTestCampaignDialog({ handle, node, onStart, onClose }: {
    handle: string;
    node: FlowNode;
    onStart: (campaign: CardTestCampaign) => void;
    onClose: () => void;
}) {
    const [form] = Form.useForm<CampaignFields>();
    const client = useWorkerClient();
    const { waitForBoardWrites } = useHybridflow();
    const { agents, loading: loadingAgents } = useAgents();
    const resources = useResourceClient();
    const harnessOptions = useHarnessOptions();
    const [versions, setVersions] = useState<AgentVersionDto[]>([]);
    const [versionError, setVersionError] = useState('');
    const [loadingVersions, setLoadingVersions] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const ai = node.type === 'ai';
    const agentId = ai ? node.settings.agent : undefined;
    const selectedAgent = agents.find(agent => agent.id === agentId);
    const harness = node.settings.harness || selectedAgent?.harnesses[0] || agentId || '';
    const offer = harnessOptions.optionsFor(harness);
    const profile = offer.profiles?.find(item => item.id === (node.settings.profileId || offer.defaultProfileId));
    const modelOptions = (profile?.models ?? offer.models).map(model => ({ ...model, title: '' }));
    const testOptions = (node.tests ?? []).map(test => ({
        value: test.id, label: test.name, title: '',
    }));
    const evaluatorChoices = agents.filter(agent => !agent.archived && !!agent.published && agent.id !== agentId)
        .flatMap(agent => (agent.published?.harnesses ?? agent.harnesses).map(value => ({
            value: JSON.stringify({ agentId: agent.id, harness: value } satisfies CardTestEvaluator),
            label: `${agent.name} · ${harnessOptions.optionsFor(value).label || value}`, title: '',
        })));
    useEffect(() => {
        if (!agentId || !resources) return;
        let active = true;
        setLoadingVersions(true);
        resources.agentVersions(agentId).then(offers => {
            if (active) setVersions(offers.filter(version => version.commit && version.commit !== selectedAgent?.published?.commit));
        }).catch(cause => {
            if (active) setVersionError(testProblem(cause));
        }).finally(() => {
            if (active) setLoadingVersions(false);
        });
        return () => { active = false; };
    }, [agentId, resources, selectedAgent?.published?.commit]);

    const testIds = Form.useWatch('testIds', form) ?? testOptions.map(test => test.value);
    const repetitions = Form.useWatch('repetitions', form) ?? 1;
    const configurations = 1 + (Form.useWatch('models', form)?.length ?? 0) + (Form.useWatch('commits', form)?.length ?? 0);
    const total = testIds.length * repetitions * configurations;
    const overLimit = configurations > 8 || total > 40;
    async function start(fields: CampaignFields) {
        setSaving(true);
        setError('');
        try {
            if (!await waitForBoardWrites()) throw new Error('The card could not be saved. Check your edits and try again.');
            const campaign = await client.startCardTestCampaign(handle, node.id, {
                testIds: fields.testIds, repetitions: fields.repetitions,
                variants: [
                    ...(fields.models ?? []).map(model => ({ model })),
                    ...(fields.commits ?? []).map(agentCommit => ({ agentCommit })),
                ],
                evaluator: fields.evaluator ? JSON.parse(fields.evaluator) as CardTestEvaluator : undefined,
            });
            onStart(campaign);
        } catch (cause) {
            setError(testProblem(cause));
        } finally {
            setSaving(false);
        }
    }

    return <Modal open title="Run test campaign" okText="Run campaign" confirmLoading={saving} onOk={() => form.submit()}
        okButtonProps={{ disabled: overLimit || total === 0 }} onCancel={onClose} closable={!saving} keyboard={!saving}
        cancelButtonProps={{ disabled: saving }} mask={{ closable: false }}>
        <Form form={form} layout="vertical" disabled={saving} onFinish={start}
            initialValues={{ testIds: testOptions.map(test => test.value), repetitions: 2 }}>
            <Form.Item name="testIds" label="Tests" rules={[{ required: true, type: 'array', min: 1 }]}>
                <Select mode="multiple" options={testOptions} maxTagCount="responsive" />
            </Form.Item>
            <Form.Item name="repetitions" label="Repetitions per test" rules={[{ required: true, type: 'integer', min: 1, max: 10 }]}>
                <InputNumber min={1} max={10} precision={0} />
            </Form.Item>
            {ai && <>
                <Form.Item name="models" label="Additional models">
                    <Select mode="tags" options={modelOptions} maxTagCount="responsive" placeholder="Choose or enter models" />
                </Form.Item>
                {agentId && <Form.Item name="commits" label="Additional agent publications" help={versionError || undefined}>
                    <Select mode="multiple" loading={loadingVersions} maxTagCount="responsive" placeholder="Choose published versions"
                        options={versions.map(version => ({
                            value: version.commit!, label: version.version || version.tag || version.commit!.slice(0, 12), title: '',
                        }))} />
                </Form.Item>}
            </>}
            <Form.Item name="evaluator" label="AI evaluator" extra={evaluatorChoices.length || loadingAgents
                ? 'Applies the criteria saved with each selected test.'
                : 'No evaluator is available. You can run and compare tests using their automatic or manual verdicts.'}>
                <Select allowClear options={evaluatorChoices} loading={loadingAgents} placeholder="No evaluator" disabled={evaluatorChoices.length === 0} />
            </Form.Item>
            <div aria-live="polite">{total} {total === 1 ? 'attempt' : 'attempts'} including the card configuration</div>
            {overLimit && <Alert type="warning" title="Select at most 8 configurations and 40 attempts." />}
            {error && <Alert type="error" title={error} />}
        </Form>
    </Modal>;
}
