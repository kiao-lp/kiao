import { parse } from 'yaml';
import { extractName, storePathOf } from 'kiao-worker/utils';
import { headingTextOf, markdownFrontMatter, splitSections } from '@kiao-dashboard-kit/markdown';
import type { Register } from './constants';

export interface Source {
    path: string;
    name: string;
    definition?: string;
    metrics?: string;
}

export interface ArchitectureRecord {
    id: string;
    title: string;
    status: string;
    date: string;
    tags: string[];
    sourceName: string;
    path: string;
    heading?: string;
    statement?: string;
}

export const displayNameOf = (source: Source): string =>
    source.name.trim() || extractName(source.path) || source.path;

export const sourcePath = (path: string): string => storePathOf(path.trim()).replace(/\/+$/, '');

export const readSources = (raw: unknown): Source[] => {
    if (!Array.isArray(raw)) return [];
    const sources: Source[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const path = typeof entry.path === 'string' ? sourcePath(entry.path) : '';
        if (!path || seen.has(path)) continue;
        seen.add(path);
        const source: Source = { path, name: typeof entry.name === 'string' ? entry.name : '' };
        for (const key of ['definition', 'metrics'] as const) {
            if (typeof entry[key] === 'string' && sourcePath(entry[key])) source[key] = sourcePath(entry[key]);
        }
        sources.push(source);
    }
    return sources;
};

export const sourcesFileText = (sources: Source[]): string =>
    `${JSON.stringify(sources.map(s => ({
        path: s.path, name: s.name.trim() || undefined,
        definition: s.definition?.trim() || undefined, metrics: s.metrics?.trim() || undefined,
    })), null, 2)}\n`;

export const withSourcePaths = (sources: Source[], paths: string[]): Source[] =>
    readSources([...sources, ...paths.map(path => ({ path }))]);

const textOf = (value: unknown): string => {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
};

const readDocument = (text: string) => {
    const header = markdownFrontMatter(text);
    let data: Record<string, unknown> = {};
    if (header) {
        try {
            const yaml = parse(header.yaml);
            if (yaml && typeof yaml === 'object' && !Array.isArray(yaml)) data = yaml;
        } catch {
            // Headings and filenames remain usable when the optional metadata is invalid.
        }
    }
    return {
        body: text.slice(header?.raw.length ?? 0),
        metadata: {
            status: textOf(data.status),
            date: textOf(data.date),
            tags: Array.isArray(data.tags) ? data.tags.filter((t): t is string => typeof t === 'string') : [],
        },
    };
};

const titleOf = (section: string, rank: number) => headingTextOf(section, rank).replace(/\s+#+$/, '');

export const parseDecision = (path: string, sourceName: string, text: string): ArchitectureRecord | null => {
    const { body, metadata } = readDocument(text);
    const filename = extractName(path).replace(/\.md$/i, '');
    const id = filename.split('-')[0];
    const title = titleOf(body, 1).replace(/^(?:ADR[- ]?)?\d+\s+[—–:-]\s+/i, '') || filename;
    if (!id && !title) return null;
    return { id, title, ...metadata, sourceName, path };
};

export function parseRegister(kind: Exclude<Register['key'], 'decisions'>, source: Source, text: string): ArchitectureRecord[] {
    const { body, metadata } = readDocument(text);
    const prefix = kind === 'constraints' ? 'C-' : 'P-';
    const records: ArchitectureRecord[] = [];
    const groups = splitSections(body, 2);
    for (const group of [groups.preamble, ...groups.sections]) {
        const category = titleOf(group, 2);
        for (const section of splitSections(group, 3).sections) {
            const heading = titleOf(section, 3);
            const match = /^([CP]-\d+)\s+[—–:-]\s+(.+)$/.exec(heading);
            if (!match?.[1].startsWith(prefix)) continue;
            const statement = section.replace(/^.*/, '').trim().split(/\r?\n\s*\r?\n/)[0];
            records.push({
                ...metadata, id: match[1], title: match[2], heading, statement,
                tags: category ? [...metadata.tags, category] : metadata.tags,
                sourceName: displayNameOf(source), path: source.path,
            });
        }
    }
    return records;
}

export const matchesQuery = (record: ArchitectureRecord, query: string): boolean => {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return true;
    const haystack = [record.id, record.title, record.statement, record.status, record.sourceName, ...record.tags]
        .join(' ')
        .toLowerCase();
    return wanted.split(/\s+/).every(term => haystack.includes(term));
};

export const sortByDate = (records: ArchitectureRecord[], direction: 'asc' | 'desc'): ArchitectureRecord[] =>
    [...records].sort((a, b) => {
        if (a.date === b.date) return a.id.localeCompare(b.id);
        if (!a.date) return 1;
        if (!b.date) return -1;
        return direction === 'desc' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date);
    });

export const sortById = (records: ArchitectureRecord[], direction: 'asc' | 'desc'): ArchitectureRecord[] =>
    [...records].sort((a, b) => {
        const order = a.id.localeCompare(b.id, undefined, { numeric: true });
        return direction === 'desc' ? -order : order;
    });
