/** Scheduler dates and recurring times use the runner's local clock. */
import { hasContextReference } from './nodeContext';

const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

export type Frequency = 'daily' | 'weekly' | 'monthly';
export interface Recurrence {
    frequency: Frequency;
    day: string;
    time: string;
}

const RECURRENCE = /^(?:daily|weekly (Mon|Tue|Wed|Thu|Fri|Sat|Sun)|monthly ([1-9]|[12][0-9]|3[01])) ((?:[01][0-9]|2[0-3]):[0-5][0-9])$/;

export const readRecurrence = (at: string): Recurrence | undefined => {
    const match = RECURRENCE.exec(at.trim());
    if (!match) return undefined;
    const [, weekday, day, time] = match;
    return { frequency: weekday ? 'weekly' : day ? 'monthly' : 'daily', day: weekday || day || '', time };
};

export const writeRecurrence = ({ frequency, day, time }: Recurrence): string =>
    time ? [frequency, day, time].filter(Boolean).join(' ') : '';

/** Invalid or absent values become empty (unplayable); optional seconds are discarded. */
export const readSchedule = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    const said = raw.trim();
    if (hasContextReference(said) || readRecurrence(said)) return said;
    if (!LOCAL_DATETIME.test(said)) return '';
    return said.slice(0, 16);
};

const DURATION = /^(?:[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h))+$/;
const UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000 };

/** Same positive duration grammar and upper bound as the runner's time. */
export const readDuration = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    const said = raw.trim();
    if (hasContextReference(said)) return said;
    if (!DURATION.test(said)) return '';
    const milliseconds = [...said.matchAll(/([0-9]+(?:\.[0-9]+)?)(ms|s|m|h)/g)]
        .reduce((sum, part) => sum + Number(part[1]) * UNITS[part[2]], 0);
    return milliseconds >= 0.000001 && milliseconds <= 9223372036854.775 ? said : '';
};

export const hasSchedule = (at: string, duration?: string): boolean =>
    readDuration(duration) !== '' || readSchedule(at) !== '';

export const scheduleLabel = (at: string, duration?: string): string => {
    const wait = readDuration(duration);
    if (wait) return `Wait ${wait}`;
    const said = readSchedule(at);
    if (!said || hasContextReference(said)) return said;
    const rule = readRecurrence(said);
    if (rule) {
        const every = rule.frequency === 'daily' ? 'Daily'
            : rule.frequency === 'weekly' ? `Every ${rule.day}` : `Monthly · Day ${rule.day}`;
        return `${every} · ${rule.time}`;
    }
    const when = new Date(said);
    if (Number.isNaN(when.getTime())) return said;
    return when.toLocaleString([], {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
};
