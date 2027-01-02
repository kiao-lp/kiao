import { describe, expect, it } from 'vitest';
import { boardHighlights, EXAMPLE, frameAt, isScript, parseScript, withScriptAudio } from './script';

const timing = '00:00:00,000 --> 00:00:05,000';

describe('demo script', () => {
    it('claims a dedicated suffix and leaves ordinary subtitles alone', () => {
        expect(isScript('Show.DEMO.SRT')).toBe(true);
        expect(isScript('movie.srt')).toBe(false);
        expect(isScript('demo.srt.txt')).toBe(false);
        expect(parseScript(EXAMPLE).cues).toHaveLength(2);
    });

    it('reads optional numbering, CRLF, millisecond times, text lines and escaped directives', () => {
        const script = parseScript('\uFEFF2\r\n01:02:03.045 --> 01:03:04,050 top\r\nFirst\r\n@@second\r\n \r\n'
            + timing + '\r\nLast');
        expect(script.cues).toEqual([
            { start: 3723045, end: 3784050, position: 'top', text: 'First\n@second', nodes: [], paths: [] },
            { start: 0, end: 5000, position: 'bottom', text: 'Last', nodes: [], paths: [] },
        ]);
    });

    it('associates audio with the script without rewriting its cue text', () => {
        const source = `\uFEFF1\r\n${timing}\r\nCaption\r\n@@audio is literal here\r\n`;
        const attached = withScriptAudio(source, '/demo/narration one.WAV');
        expect(attached).toBe('\uFEFF@audio /demo/narration one.WAV\r\n' + source.slice(1));
        expect(parseScript(attached)).toMatchObject({ audioFile: '/demo/narration one.WAV', cues: parseScript(source).cues });
        const replaced = withScriptAudio(attached, '/demo/narration two.mp3');
        expect(parseScript(replaced).audioFile).toBe('/demo/narration two.mp3');
        expect(withScriptAudio(replaced)).toBe(source);
        expect(parseScript('  @audio\n' + timing).error).toContain('Line 1');
        expect(withScriptAudio('  @audio\n' + timing, '/track.wav')).toBe('@audio /track.wav\n' + timing);
    });

    it('allows a cue to open pages in both areas without a subtitle', () => {
        expect(parseScript(`${timing}
@open 2 https://example.com/a?view=2
@open 1 /hybridflow/boards/tour
@open 1 /docs/Next page.md#section`).cues?.[0]).toMatchObject({
            text: '', open: { 1: '/docs/Next page.md#section', 2: 'https://example.com/a?view=2' },
        });
    });

    it.each([
        ['', 'Add a timed entry'],
        ['1\n00:61:00,000 --> 00:63:00,000', 'Line 2'],
        [timing + ' center\nTitle', 'Line 1'],
        ['00:00:01,000 --> 00:00:01,000', 'after the start'],
        ['00:00:02,000 --> 00:00:01,000', 'after the start'],
        [timing, 'Add a subtitle'],
        [timing + '\n@node', 'Line 2'],
        [timing + '\n@path a', 'two nodes'],
        [timing + '\n@path a -> -> b', 'flow node ID'],
        [timing + '\n@node <img>', 'flow node ID'],
        [timing + '\n@unknown z', 'Line 2'],
        [timing + '\n@open 3 /welcome.md', 'Line 2'],
        [timing + '\n@open 1 javascript:alert(1)', 'Line 2'],
        [timing + '\n@open 1 //example.com/', 'Line 2'],
        [timing + '\n@open 1 https://user:pass@example.com/', 'Line 2'],
        ['@audio https://example.com/track.wav\n' + timing, 'Line 1'],
        [timing + '\nCaption\n' + timing + '\nNext', 'blank line'],
        [timing + '\n@node /hybridflow/boards/x/flow-nodes/a /hybridflow/boards/y/flow-nodes/b', 'one board'],
    ])('rejects malformed input %j', (source, message) => {
        expect(parseScript(source).error).toContain(message);
    });

    it('keeps overlap, gaps and adjacent boundaries independent of script order', () => {
        const { cues } = parseScript(`00:00:02,000 --> 00:00:07,000 top
Two

${timing}
One

00:00:07,000 --> 00:00:08,000
Three`);
        expect(frameAt(cues!, -1)).toEqual({ active: [], next: 0 });
        expect(frameAt(cues!, 0)).toEqual({ active: [cues![1]], next: 2000 });
        expect(frameAt(cues!, 2000)).toEqual({ active: [cues![0], cues![1]], next: 5000 });
        expect(frameAt(cues!, 5000)).toEqual({ active: [cues![0]], next: 7000 });
        expect(frameAt(cues!, 7000)).toEqual({ active: [cues![2]], next: 8000 });
        expect(frameAt(cues!, 8000)).toBeNull();
    });

    it('collects just the directed segments of each path and the explicitly named cards', () => {
        const { cues } = parseScript(`${timing}
@path /hybridflow/boards/tour/flow-nodes/a -> b -> c
@path a->d

${timing}
@node d e
@node d`);
        expect(cues![0].text).toBe('');
        expect(boardHighlights([cues![0]], 'other', 6)).toBeNull();
        expect(boardHighlights(cues!, 'other', 6)).toEqual({ thickness: 6, nodes: new Set(['d', 'e']), paths: new Map() });
        expect(boardHighlights(cues!, 'tour', 2)).toEqual({
            thickness: 2,
            nodes: new Set(['d', 'e']),
            paths: new Map([['a', new Set(['b', 'd'])], ['b', new Set(['c'])]]),
        });
    });
});
