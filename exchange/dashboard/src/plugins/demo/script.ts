import { parseHybridflowLink } from 'kiao-worker/utils';
import type { BoardHighlights } from '@kiao-dashboard-kit/capabilities';
import { isAudioPath } from '@kiao-dashboard-kit/media-files';

export const DEMO_SUFFIX = '.demo.srt';
export const isScript = (path: string) => path.toLowerCase().endsWith(DEMO_SUFFIX);

export const EXAMPLE = `1
00:00:00,000 --> 00:00:04,000 top
Welcome to the demonstration.

2
00:00:04,000 --> 00:00:09,000 bottom
@node start
@path start -> review
Follow the arrow to the review.
`;

export interface Cue {
    start: number;
    end: number;
    position: 'top' | 'bottom';
    text: string;
    board?: string;
    nodes: string[];
    paths: string[][];
    open?: DemoDestinations;
}

export type DemoDestinations = Partial<Record<1 | 2, string>>;
export type Script = { audioFile?: string } & ({ cues: Cue[]; error?: undefined } | { error: string; cues?: undefined });

const audioDirective = (line: string) => {
    const match = /^@audio(?:\s+(.*))?$/.exec(line.trim());
    return match ? match[1] ?? '' : undefined;
};

/** Change only the optional header, preserving the timing script and its line endings. */
export function withScriptAudio(source: string, audioFile?: string): string {
    const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = source.slice(bom.length);
    const parts = body.split(/(\r\n?|\n)/);
    const first = parts.findIndex(part => part.trim());
    if (first !== -1 && audioDirective(parts[first]) !== undefined) {
        if (audioFile) parts[first] = `@audio ${audioFile}`;
        else parts.splice(first, 2);
        return bom + parts.join('');
    }
    if (!audioFile) return source;
    return bom + `@audio ${audioFile}` + (body ? (parts[1] ?? '\n') + body : '');
}

function isStoreLink(href: string): boolean {
    return href.startsWith('/') && !href.startsWith('//') && !/[\u0000-\u001f\u007f\\]/.test(href);
}

function isNavigationTarget(href: string): boolean {
    if (isStoreLink(href)) return true;
    if (!/^https?:\/\//i.test(href) || /[\u0000-\u001f\u007f\\]/.test(href)) return false;
    try {
        const url = new URL(href);
        return !!url.hostname && !url.username && !url.password;
    } catch {
        return false;
    }
}

function time(value: string) {
    const match = /^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
    if (!match) return null;
    const [, hours, minutes, seconds, ms] = match;
    return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(ms);
}

export function parseScript(source: string): Script {
    const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
    const cues: Cue[] = [];
    const first = lines.findIndex(line => line.trim());
    const audioFile = audioDirective(lines[first] ?? '');
    let i = audioFile === undefined ? 0 : first;
    const problem = (message: string) => ({ audioFile, error: `Line ${i + 1}. ${message}` });
    if (audioFile !== undefined) {
        if (!isStoreLink(audioFile) || !isAudioPath(audioFile)) return problem('Choose an audio file in the Audio tab.');
        i++;
    }
    while (i < lines.length) {
        if (!lines[i].trim()) { i++; continue; }
        if (/^\d+$/.test(lines[i].trim())) i++;
        const timing = /^(\S+)\s+-->\s+(\S+)(?:\s+(top|bottom))?$/.exec(lines[i]?.trim());
        const start = timing && time(timing[1]);
        const end = timing && time(timing[2]);
        if (!timing || start === null || end === null) {
            return problem('Use 00:00:00,000 --> 00:00:05,000 followed by top or bottom.');
        }
        if (end <= start) return problem('Set the end time after the start.');
        const cue: Cue = { start, end, position: timing[3] === 'top' ? 'top' : 'bottom', text: '', nodes: [], paths: [] };
        const text: string[] = [];
        const header = i++;
        while (i < lines.length && lines[i].trim()) {
            const value = lines[i].trim();
            if (value.startsWith('@') && !value.startsWith('@@')) {
                const directive = /^@(node|path|open)\s+(.+)$/.exec(value);
                if (!directive) return problem('Use @node id, @path from -> to or @open 1 URL. Start literal text with @@.');
                if (directive[1] === 'open') {
                    const destination = /^([12])\s+(.+)$/.exec(directive[2]);
                    if (!destination || !isNavigationTarget(destination[2])) {
                        return problem('Use @open 1 URL or @open 2 URL with a Dashboard link or an HTTP or HTTPS address.');
                    }
                    const area = destination[1] === '1' ? 1 : 2;
                    cue.open = { ...cue.open, [area]: destination[2] };
                    i++;
                    continue;
                }
                const path = directive[1] === 'path';
                const targets = path ? directive[2].split(/\s*->\s*/) : directive[2].split(/\s+/);
                if (path && targets.length < 2) return problem('A path needs at least two nodes, e.g. @path start -> review.');
                const ids: string[] = [];
                for (const target of targets) {
                    const link = parseHybridflowLink(target);
                    if (link?.flowNodeId) {
                        if (cue.board && link.board !== cue.board) return problem('Use links from one board per entry.');
                        cue.board = link.board;
                        ids.push(link.flowNodeId);
                    } else if (/^[\w-]+$/.test(target)) ids.push(target);
                    else return problem('Use a flow node ID or a Hybridflow link to a flow node.');
                }
                if (path) cue.paths.push(ids);
                else cue.nodes.push(...ids);
            } else {
                if (/^\d+:\d+:\d+[,.]\d+\s+-->/.test(value)) return problem('Leave a blank line between entries.');
                text.push(lines[i].replace(/^(\s*)@@/, '$1@'));
            }
            i++;
        }
        if (!text.length && !cue.nodes.length && !cue.paths.length && !cue.open) {
            return { audioFile, error: `Line ${header + 1}. Add a subtitle, a node, a path or a URL to open.` };
        }
        cues.push({ ...cue, text: text.join('\n') });
    }
    return cues.length ? { audioFile, cues } : { audioFile, error: 'Add a timed entry to start the demo.' };
}

/** Intervals include their start and exclude their end. A silent gap still has a next boundary. */
export function frameAt(cues: Cue[], elapsed: number) {
    const active: Cue[] = [];
    let next = Infinity;
    for (const cue of cues) {
        if (cue.start > elapsed) next = Math.min(next, cue.start);
        else if (cue.end > elapsed) {
            active.push(cue);
            next = Math.min(next, cue.end);
        }
    }
    return next === Infinity ? null : { active, next };
}

export function boardHighlights(active: Cue[], slug: string, thickness: number): BoardHighlights | null {
    const nodes = new Set<string>();
    const paths = new Map<string, Set<string>>();
    for (const cue of active) {
        if (cue.board && cue.board !== slug) continue;
        for (const id of cue.nodes) nodes.add(id);
        for (const path of cue.paths) {
            for (let i = 1; i < path.length; i++) {
                const from = path[i - 1];
                if (!paths.has(from)) paths.set(from, new Set());
                paths.get(from)!.add(path[i]);
            }
        }
    }
    return nodes.size || paths.size ? { nodes, paths, thickness } : null;
}
