export interface CardTestExpectations {
    schema?: Record<string, unknown> | boolean;
    output?: unknown;
    cel?: string[];
    exitCode?: number;
    status?: 'done' | 'blocked' | 'error';
    criteria?: string;
}

export interface CardTestDefinition {
    id: string;
    name: string;
    description?: string;
    input?: unknown;
    variables?: Record<string, unknown>;
    /** Omit to inherit the card profile. An empty string selects the worker host. */
    containerProfile?: string;
    expect?: CardTestExpectations;
}

export type CardTestVerdict = 'passed' | 'failed';

export interface CardTestReview {
    verdict: CardTestVerdict;
    note?: string;
    by?: string;
    at: string;
}

export interface CardTestConfiguration {
    runnerId?: string;
    containerProfile: string;
    containerRevision?: string;
    folder: string;
    scriptType?: string;
    timeoutSeconds?: number;
    environment?: string[];
    agentName?: string;
    agentId?: string;
    agentVersion?: string;
    agentCommit?: string;
    harness?: string;
    profileId?: string;
    profileRevision?: number;
    harnessVersion?: string;
    model?: string;
    effort?: string;
    permission?: string;
    outputSchema?: unknown;
}

export interface CardTestAttempt {
    campaignId?: string;
    variantId?: string;
    repetition?: number;
    context?: { board?: Record<string, unknown>; workflow?: Record<string, unknown>; roles?: Record<string, string> };
    contextOmitted?: boolean;
    id: string;
    state: 'running' | 'error' | 'review' | CardTestVerdict;
    startedAt: string;
    expiresAt: string;
    durationMs?: number;
    definition: CardTestDefinition;
    cardRevision: number;
    fingerprint: string;
    source: string;
    renderedPrompt?: string;
    configuration: CardTestConfiguration;
    conversationId?: string;
    exitCode?: number;
    status?: CardTestExpectations['status'];
    output?: unknown;
    stdout?: string;
    stderr?: string;
    reply?: string;
    stdoutTruncated?: boolean;
    stderrTruncated?: boolean;
    replyTruncated?: boolean;
    costUSD?: number;
    error?: string;
    differences?: string[];
    review?: CardTestReview;
    evaluation?: CardTestEvaluation;
}

export interface CardTestView {
    definition: CardTestDefinition;
    containerProfile: string;
    attempt: CardTestAttempt | null;
    stale: boolean;
}

export interface CardTestEvaluator {
    agentId: string;
    harness?: string;
    profileId?: string;
}

export interface CardTestEvaluation {
    state: CardTestVerdict | 'unavailable' | 'error' | 'running';
    evaluator: CardTestEvaluator;
    configuration: CardTestConfiguration;
    reason?: string;
    error?: string;
    conversationId?: string;
    durationMs?: number;
    costUSD?: number;
}

export interface CardTestVariantRequest {
    model?: string;
    agentCommit?: string;
}

export interface CardTestVariant extends CardTestVariantRequest {
    id: string;
    label: string;
}

export interface CardTestCampaignRequest {
    revision?: number;
    testIds: string[];
    repetitions: number;
    variants?: CardTestVariantRequest[];
    evaluator?: CardTestEvaluator;
}

export interface CardTestCampaign {
    id: string;
    cardRevision: number;
    startedAt: string;
    quickTestId?: string;
    state: 'running' | 'complete' | 'interrupted';
    completed: number;
    total: number;
    repetitions: number;
    tests: { id: string; name: string }[];
    variants: CardTestVariant[];
    evaluator?: CardTestEvaluator;
}

export interface CardTestHistory {
    campaigns: CardTestCampaign[];
    nextBefore?: number;
}

export interface CardTestAttemptSummary {
    id: string;
    testId: string;
    variantId: string;
    repetition: number;
    startedAt: string;
    state: CardTestAttempt['state'];
    durationMs?: number;
    costUSD?: number;
    manualVerdict?: CardTestVerdict;
    evaluationState?: CardTestEvaluation['state'];
}

export interface CardTestCampaignDetail extends CardTestCampaign {
    attempts: CardTestAttemptSummary[];
}

export type CardTestVerdictSource = 'automatic' | 'manual' | 'evaluator';

export interface CardTestComparisonSelection {
    campaignId: string;
    variantId: string;
}

export interface CardTestComparisonRequest {
    baseline: CardTestComparisonSelection;
    candidate: CardTestComparisonSelection;
    verdict?: CardTestVerdictSource;
}

export interface CardTestMeasure {
    samples: number;
    mean: number;
    min: number;
    max: number;
}

export interface CardTestStatistics {
    planned: number;
    passed: number;
    failed: number;
    errors: number;
    unreviewed: number;
    pending: number;
    passRate?: number;
    errorRate?: number;
    outputSamples: number;
    distinctOutputs: number;
    durationMs: CardTestMeasure;
    costUSD: CardTestMeasure;
}

export interface CardTestCaseComparison {
    id: string;
    name: string;
    baseline?: CardTestStatistics;
    candidate?: CardTestStatistics;
    caseChanged?: boolean;
    regression: boolean;
    durationDeltaMs?: number;
    costDeltaUSD?: number;
}

export interface CardTestComparison {
    verdict: CardTestVerdictSource;
    tests: CardTestCaseComparison[];
}
