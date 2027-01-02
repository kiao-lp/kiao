import { frameAt, type Cue, type DemoDestinations } from './script';

interface PlaybackEvents {
    show: (active: Cue[]) => void;
    loadingAudio: (loading: boolean) => void;
    audioError: () => void;
    open: (destinations: DemoDestinations) => void;
    finish: () => void;
}

export function playCues(cues: Cue[], audio: HTMLAudioElement | undefined, signal: AbortSignal, events: PlaybackEvents) {
    let audioClock = audio;
    let silentStart = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const openings = cues.filter(cue => cue.open).sort((left, right) => left.start - right.start);
    let nextOpening = 0;

    const clearTimer = () => {
        clearTimeout(timer);
        timer = undefined;
    };
    const releaseAudio = () => {
        const media = audioClock;
        if (!media) return;
        audioClock = undefined;
        media.pause();
        media.removeAttribute('src');
        media.load();
    };
    signal.addEventListener('abort', () => {
        clearTimer();
        releaseAudio();
    }, { once: true });

    const advance = (schedule = true) => {
        clearTimer();
        // Read the clock again after buffering or a late timer callback.
        const elapsed = audioClock ? audioClock.currentTime * 1000 : performance.now() - silentStart;
        const frame = frameAt(cues, elapsed);
        if (!frame) return events.finish();
        events.show(frame.active);
        let destinations: DemoDestinations | undefined;
        while (nextOpening < openings.length && openings[nextOpening].start <= elapsed) {
            destinations = { ...destinations, ...openings[nextOpening++].open };
        }
        if (destinations) events.open(destinations);
        if (schedule) {
            // The browser can report the same media time across several timer ticks.
            const delay = Math.max(audioClock ? 16 : 1, Math.ceil(frame.next - elapsed));
            timer = setTimeout(advance, delay);
        }
    };
    if (!audio) {
        advance();
        return;
    }

    const holdFrame = () => {
        if (audioClock && timer !== undefined) advance(false);
    };
    const continueSilently = (failed: boolean) => {
        if (!audioClock || signal.aborted) return;
        silentStart = performance.now() - audioClock.currentTime * 1000;
        releaseAudio();
        if (failed) events.audioError();
        events.loadingAudio(false);
        advance();
    };
    const onError = () => continueSilently(true);

    audio.addEventListener('playing', () => {
        if (!audioClock) return;
        events.loadingAudio(false);
        advance();
    }, { signal });
    audio.addEventListener('waiting', () => {
        if (!audioClock) return;
        events.loadingAudio(true);
        holdFrame();
    }, { signal });
    audio.addEventListener('pause', holdFrame, { signal });
    audio.addEventListener('ended', () => continueSilently(false), { signal });
    audio.addEventListener('error', onError, { signal });
    // Called directly from Start demo so the browser can use the click to allow sound.
    void audio.play().catch(onError);
}
