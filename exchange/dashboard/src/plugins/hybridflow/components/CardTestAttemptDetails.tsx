import { useState } from 'react';
import { Alert, Button, Input, Select, Tag } from 'antd';
import { Tooltip } from '@kiao-dashboard-core';
import type { CardTestAttempt, CardTestDefinition, CardTestEvaluation, CardTestVerdict } from 'kiao-worker';
import styles from '../Hybridflow.module.css';

export const profileName = (profile: string) => profile || 'Worker host';
export const testProblem = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
export const attemptLabels = {
    running: 'Running', passed: 'Passed', failed: 'Failed', review: 'Review needed', error: 'Execution error',
};

function JsonDetails({ title, value }: { title: string; value: unknown }) {
    if (value === undefined) return null;
    return <TextDetails title={title} text={JSON.stringify(value, null, 2)} />;
}

function TextDetails({ title, text }: { title: string; text?: string }) {
    if (text === undefined) return null;
    return <details>
        <summary>{title}</summary>
        <pre className={styles.testEvidence}>{text}</pre>
    </details>;
}

export function TestDefinition({ test }: { test: CardTestDefinition }) {
    if (test.input === undefined && !test.variables && !test.expect) return null;
    return <details>
        <summary>Example and expectations</summary>
        <JsonDetails title="JSON input" value={test.input} />
        <JsonDetails title="Context variables" value={test.variables} />
        <Expected test={test} />
    </details>;
}

function Expected({ test }: { test: CardTestDefinition }) {
    const expect = test.expect;
    return <>
        {expect?.exitCode !== undefined && <div>Expected exit code {expect.exitCode}</div>}
        {expect?.status && <div>Expected AI status {expect.status}</div>}
        <JsonDetails title="Expected JSON output" value={expect?.output} />
        <TextDetails title="AI evaluation criteria" text={expect?.criteria} />
        <JsonDetails title="Expected JSON Schema" value={expect?.schema} />
        {!!expect?.cel?.length && <TextDetails title="Expected CEL conditions" text={expect.cel.join('\n')} />}
    </>;
}

export function TestAttemptDetails({ attempt, onReview, latest }: {
    attempt: CardTestAttempt;
    latest?: boolean;
    onReview: (verdict: CardTestVerdict, note: string) => Promise<void>;
}) {
    const cfg = attempt.configuration;
    const [verdict, setVerdict] = useState<CardTestVerdict>();
    const [note, setNote] = useState(attempt.review?.note ?? '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    async function record() {
        if (!verdict) return;
        setSaving(true);
        setError('');
        try {
            await onReview(verdict, note);
            setVerdict(undefined);
        } catch (cause) {
            setError(testProblem(cause));
        } finally {
            setSaving(false);
        }
    }
    return <>
        <div className="kiao-form-row">
            <strong>{attempt.state === 'running' ? 'Attempt in progress' : `${latest ? 'Last attempt' : 'Attempt'} · ${attemptLabels[attempt.state]}`}</strong>
            {attempt.durationMs !== undefined && <span>{(attempt.durationMs / 1000).toFixed(2)} s</span>}
            {attempt.costUSD !== undefined && <span>USD {attempt.costUSD}</span>}
        </div>
        <div>{[profileName(cfg.containerProfile), cfg.harness, cfg.profileId, cfg.model, cfg.effort].filter(Boolean).join(' · ')}</div>
        <div>{new Date(attempt.startedAt).toLocaleString()}</div>
        {attempt.error && <Alert type="error" title={attempt.error} />}
        {attempt.exitCode !== undefined && <div>Observed exit code {attempt.exitCode}</div>}
        {attempt.status && <div>Observed AI status {attempt.status}</div>}
        {!!attempt.differences?.length && <ul>{attempt.differences.map((difference, i) => <li key={i}>{difference}</li>)}</ul>}
        <div>{attempt.definition.name}</div>
        <Expected test={attempt.definition} />
        <JsonDetails title="Observed JSON output" value={attempt.output} />
        <TextDetails title={attempt.stdoutTruncated ? 'Stdout (truncated)' : 'Stdout'} text={attempt.stdout} />
        <TextDetails title={attempt.stderrTruncated ? 'Stderr (truncated)' : 'Stderr'} text={attempt.stderr} />
        <TextDetails title={attempt.replyTruncated ? 'AI reply (truncated)' : 'AI reply'} text={attempt.reply} />
        <TextDetails title={cfg.scriptType ? 'Tested script' : 'Tested prompt'} text={attempt.source} />
        <TextDetails title="Rendered prompt" text={attempt.renderedPrompt} />
        <JsonDetails title="Execution configuration" value={cfg} />
        <JsonDetails title="Tested input and variables" value={{ input: attempt.definition.input, variables: attempt.definition.variables }} />
        <JsonDetails title="Effective context" value={attempt.context} />
        {attempt.contextOmitted && <span>The effective context was too large to keep in this record.</span>}
        {attempt.evaluation && <EvaluationDetails evaluation={attempt.evaluation} />}
        {attempt.review && <div>Manual verdict · {attemptLabels[attempt.review.verdict]}{attempt.review.note && ` · ${attempt.review.note}`}</div>}
        {attempt.durationMs !== undefined && <div className="kiao-form-stack">
            <div className="kiao-form-row">
                <Tooltip title={<strong>Manual verdict</strong>} trigger={['hover', 'focus']}>
                    <Select size="small" aria-label="Manual verdict" placeholder="Manual verdict" value={verdict}
                        options={[{ value: 'passed', label: 'Passed', title: '' }, { value: 'failed', label: 'Failed', title: '' }]}
                        onChange={setVerdict} disabled={saving} />
                </Tooltip>
                <Button size="small" disabled={!verdict} loading={saving} onClick={() => void record()}>Record verdict</Button>
            </div>
            <Tooltip title={<strong>Verdict note</strong>} trigger={['hover', 'focus']}>
                <Input size="small" aria-label="Verdict note" placeholder="Verdict note" value={note} onChange={event => setNote(event.target.value)} />
            </Tooltip>
            {error && <Alert type="error" title={error} />}
        </div>}
    </>;
}


function EvaluationDetails({ evaluation }: { evaluation: CardTestEvaluation }) {
    const cfg = evaluation.configuration;
    const labels = { passed: 'Passed', failed: 'Failed', unavailable: 'Unavailable', error: 'Evaluation error', running: 'Running' };
    const identity = [cfg.agentName || evaluation.evaluator.agentId, cfg.agentVersion && `v${cfg.agentVersion}`, cfg.model].filter(Boolean).join(' · ');
    return <div className="kiao-form-stack">
        <div className="kiao-form-row">
            <strong>AI evaluator · {identity}</strong>
            <Tag>{labels[evaluation.state]}</Tag>
            {evaluation.durationMs !== undefined && <span>{(evaluation.durationMs / 1000).toFixed(2)} s</span>}
            {evaluation.costUSD !== undefined && <span>USD {evaluation.costUSD}</span>}
        </div>
        {evaluation.reason && <div>{evaluation.reason}</div>}
        {evaluation.error && <div>{evaluation.error}</div>}
        <JsonDetails title="Evaluator configuration" value={cfg} />
    </div>;
}
