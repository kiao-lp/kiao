import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from 'src/test/render';
import { PlaybackProvider, Subtitles, useHighlights, usePlayer } from './playback';
import { parseScript } from './script';

const { warn, openDestinations } = vi.hoisted(() => ({ warn: vi.fn(), openDestinations: vi.fn() }));
vi.mock('./navigation', () => ({ useDemoNavigation: () => openDestinations }));
vi.mock('@kiao-dashboard-core', async () => {
    const { useState } = await import('react');
    return {
        message: { warning: warn },
        useGlobalViewState: (_: string, defaults: unknown) => useState(defaults),
    };
});

const cues = parseScript(`00:00:01,000 --> 00:00:02,000 top
@node first
@open 1 /first.md
A

00:00:03,000 --> 00:00:05,000
@path first -> second
@open 2 /second.md
B`).cues!;

function Controls() {
    const { start, stop, playing, configure } = usePlayer();
    const [audioUrl, setAudioUrl] = useState<string>();
    return <>
        <button onClick={() => playing ? stop() : start('test.demo.srt', cues, audioUrl)}>{playing ? 'Stop' : 'Play'}</button>
        <button onClick={() => configure({ area: 'center-2', fontSize: 56, thickness: 12 })}>Configure</button>
        <button onClick={() => {
            setAudioUrl('/api/files/getFile?path=narration.wav');
            configure({ playAudio: true });
        }}>Add audio</button>
    </>;
}

function Board() {
    const marks = useHighlights('board');
    return <output>{marks?.nodes.has('first') ? 'Card' : marks?.paths.get('first')?.has('second') ? 'Path' : 'None'}
        {marks?.thickness}</output>;
}

function App({ visible = true }) {
    return <PlaybackProvider>
        {visible && <Controls />}
        <Board />
        <Subtitles area="global" />
        <Subtitles area="center-2" />
    </PlaybackProvider>;
}

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

function stubAudio() {
    const audio = document.createElement('audio');
    const play = vi.spyOn(audio, 'play').mockResolvedValue();
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {});
    vi.spyOn(audio, 'load').mockImplementation(() => {});
    vi.spyOn(window, 'Audio').mockImplementation(function (url) {
        if (url) audio.src = url;
        return audio;
    });
    return { audio, play, pause };
}

describe('presentation lifetime', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        warn.mockClear();
        openDestinations.mockClear();
        vi.useRealTimers();
    });

    it('plays across unmounting the panel, silent gaps and live setting changes, then clears itself', () => {
        vi.useFakeTimers();
        const { rerender } = render(<App />);
        fireEvent.click(screen.getByText('Play'));
        expect(screen.getByText('None')).toBeVisible();
        advance(1000);
        expect(screen.getByText('A').parentElement).toHaveAttribute('data-area', 'global');
        expect(screen.getByText('Card4')).toBeVisible();
        fireEvent.click(screen.getByText('Configure'));
        expect(screen.getByText('A').parentElement).toHaveStyle({ fontSize: '56px' });
        expect(screen.getByText('A').parentElement).toHaveAttribute('data-area', 'center-2');
        rerender(<App visible={false} />);
        advance(1000);
        expect(screen.queryByText('A')).toBeNull();
        expect(screen.getByText('None')).toBeVisible();
        advance(1000);
        expect(screen.getByText('B').parentElement).toHaveAttribute('data-position', 'bottom');
        expect(screen.getByText('Path12')).toBeVisible();
        advance(2000);
        rerender(<App />);
        expect(screen.getByText('Play')).toBeVisible();
        expect(screen.queryByText('B')).toBeNull();
        expect(screen.getByText('None')).toBeVisible();
    });

    it('cancels pending changes on stop, restart and provider removal', () => {
        vi.useFakeTimers();
        const { unmount } = render(<App />);
        fireEvent.click(screen.getByText('Play'));
        advance(1100);
        fireEvent.click(screen.getByText('Stop'));
        expect(screen.queryByText('A')).toBeNull();
        expect(screen.getByText('None')).toBeVisible();
        advance(3000);
        expect(screen.queryByText('B')).toBeNull();
        fireEvent.click(screen.getByText('Play'));
        advance(1000);
        expect(screen.getByText('A')).toBeVisible();
        unmount();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('follows the audio clock through buffering and continues from the end of a shorter recording', () => {
        vi.useFakeTimers();
        const { audio, play, pause } = stubAudio();
        render(<App />);
        fireEvent.click(screen.getByText('Add audio'));
        fireEvent.click(screen.getByText('Play'));
        expect(play).toHaveBeenCalledOnce();
        advance(2000);
        expect(screen.queryByText('A')).toBeNull();
        expect(openDestinations).not.toHaveBeenCalled();

        fireEvent(audio, new Event('playing'));
        advance(1000);
        expect(screen.queryByText('A')).toBeNull();
        audio.currentTime = 1.2;
        advance(1000);
        expect(screen.getByText('A')).toBeVisible();
        expect(screen.getByText('Card4')).toBeVisible();
        expect(openDestinations).toHaveBeenCalledExactlyOnceWith({ 1: '/first.md' }, expect.any(AbortSignal));

        fireEvent(audio, new Event('waiting'));
        advance(6000);
        expect(screen.getByText('A')).toBeVisible();
        expect(openDestinations).toHaveBeenCalledOnce();
        audio.currentTime = 3.5;
        fireEvent(audio, new Event('playing'));
        expect(screen.getByText('B')).toBeVisible();
        expect(screen.getByText('Path4')).toBeVisible();
        expect(openDestinations).toHaveBeenLastCalledWith({ 2: '/second.md' }, expect.any(AbortSignal));

        fireEvent(audio, new Event('ended'));
        expect(pause).toHaveBeenCalledOnce();
        expect(audio).not.toHaveAttribute('src');
        advance(1499);
        expect(screen.getByText('B')).toBeVisible();
        advance(1);
        expect(screen.queryByText('B')).toBeNull();
        expect(screen.getByText('Play')).toBeVisible();
        expect(openDestinations).toHaveBeenCalledTimes(2);
    });

    it('plays the script if audio fails and ignores a pending audio failure after stopping', async () => {
        vi.useFakeTimers();
        const { audio, play, pause } = stubAudio();
        render(<App />);
        fireEvent.click(screen.getByText('Add audio'));
        play.mockRejectedValueOnce(new DOMException('Cannot play', 'NotSupportedError'));
        await act(async () => { fireEvent.click(screen.getByText('Play')); });
        fireEvent(audio, new Event('error'));
        expect(warn).toHaveBeenCalledOnce();
        advance(1000);
        expect(screen.getByText('A')).toBeVisible();
        fireEvent.click(screen.getByText('Stop'));

        const pending = Promise.withResolvers<void>();
        play.mockReturnValueOnce(pending.promise);
        fireEvent.click(screen.getByText('Play'));
        fireEvent.click(screen.getByText('Stop'));
        await act(async () => { pending.reject(new DOMException('Stopped', 'AbortError')); });
        expect(pause).toHaveBeenCalledTimes(2);
        expect(audio).not.toHaveAttribute('src');
        expect(warn).toHaveBeenCalledOnce();
        advance(6000);
        expect(screen.getByText('Play')).toBeVisible();
        expect(screen.queryByText('B')).toBeNull();
    });
});
