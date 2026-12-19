export interface HarnessUsageCondition {
    harness?: string;
    windowMinutes?: number;
    operator?: '>=' | '<=';
    percent?: number;
}

export interface HarnessUsageFields {
    harnessUsage?: HarnessUsageCondition;
}

export const isUsagePercent = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;

export const isUsageWindow = (minutes: unknown): minutes is number =>
    typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes > 0;

export function readHarnessUsage(type: string | undefined, raw: unknown): HarnessUsageFields {
    if (type !== 'harness-usage' || !raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const { harness, windowMinutes, operator, percent } = raw as Record<string, unknown>;
    const condition: HarnessUsageCondition = {};
    if (typeof harness === 'string' && harness.trim()) {
        condition.harness = harness.trim();
        if (isUsageWindow(windowMinutes)) condition.windowMinutes = windowMinutes;
    }
    if (operator === '>=' || operator === '<=') condition.operator = operator;
    if (isUsagePercent(percent)) condition.percent = percent;
    return { harnessUsage: condition };
}

export function usageWindowLabel(minutes: number, short = false): string {
    const [count, unit, abbreviation] = minutes % 1440 === 0 ? [minutes / 1440, 'day', 'd'] as const
        : minutes % 60 === 0 ? [minutes / 60, 'hour', 'h'] as const : [minutes, 'minute', ' min'] as const;
    return short ? `${count}${abbreviation}` : `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export function usageConditionLabel({ harness, windowMinutes, operator, percent }: HarnessUsageCondition = {}): string {
    if (!harness || !windowMinutes || !operator || percent === undefined) return '';
    return `${harness} · ${usageWindowLabel(windowMinutes, true)} ${operator === '>=' ? '≥' : '≤'} ${percent}%`;
}
