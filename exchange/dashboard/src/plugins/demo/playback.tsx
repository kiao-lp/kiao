import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { message, useGlobalViewState, type AreaOverlay, type OverlayArea } from '@kiao-dashboard-core';
import { useDemoNavigation } from './navigation';
import { playCues } from './playCues';
import { boardHighlights, type Cue } from './script';
import styles from './Demo.module.css';

export interface Settings {
    fontSize: number;
    area: OverlayArea;
    thickness: number;
    playAudio: boolean;
}

const settingsOf = ({ fontSize = 32, area = 'global', thickness = 4, playAudio = false }: Partial<Settings> = {}): Settings =>
    ({ fontSize, area, thickness, playAudio });
const defaults = settingsOf();

interface Player {
    settings: Settings;
    configure: (changes: Partial<Settings>) => void;
    playing?: string;
    loadingAudio: boolean;
    active: Cue[];
    start: (path: string, cues: Cue[], audioUrl?: string) => void;
    stop: () => void;
}

const Playback = createContext<Player | null>(null);

export function usePlayer() {
    const player = useContext(Playback);
    if (!player) throw new Error('Missing Demo playback provider');
    return player;
}

export function PlaybackProvider({ children }: PropsWithChildren) {
    const [saved, save] = useGlobalViewState('demo', defaults);
    const settings = useMemo(() => settingsOf(saved), [saved]);
    const openDestinations = useDemoNavigation();
    const navigation = useRef(openDestinations);
    navigation.current = openDestinations;
    const run = useRef<AbortController | null>(null);
    const [playing, setPlaying] = useState<string>();
    const [loadingAudio, setLoadingAudio] = useState(false);
    const [active, setActive] = useState<Cue[]>([]);
    const stop = useCallback(() => {
        run.current?.abort();
        run.current = null;
        setPlaying(undefined);
        setLoadingAudio(false);
        setActive([]);
    }, []);
    useEffect(() => () => run.current?.abort(), []);

    const start = useCallback((path: string, cues: Cue[], audioUrl?: string) => {
        run.current?.abort();
        const session = new AbortController();
        run.current = session;
        const audio = settings.playAudio && audioUrl ? new Audio(audioUrl) : undefined;
        setPlaying(path);
        setLoadingAudio(!!audio);
        setActive([]);
        playCues(cues, audio, session.signal, {
            show: setActive,
            loadingAudio: setLoadingAudio,
            audioError: () => message.warning('Demo audio could not play. Check the audio file in the script’s Audio tab.'),
            open: destinations => navigation.current(destinations, session.signal),
            finish: stop,
        });
    }, [settings.playAudio, stop]);

    const player = useMemo<Player>(() => ({
        settings,
        configure: changes => save(previous => ({ ...settingsOf(previous), ...changes })),
        playing,
        loadingAudio,
        active,
        start,
        stop,
    }), [active, loadingAudio, playing, save, settings, start, stop]);

    return <Playback.Provider value={player}>{children}</Playback.Provider>;
}

export function useHighlights(slug: string) {
    const { active, settings: { thickness } } = usePlayer();
    return useMemo(() => boardHighlights(active, slug, thickness), [active, slug, thickness]);
}

export const Subtitles: AreaOverlay = ({ area }) => {
    const { active, settings } = usePlayer();
    if (settings.area !== area) return null;
    return <>{(['top', 'bottom'] as const).map(position => {
        const text = active.filter(cue => cue.position === position && cue.text).map(cue => cue.text).join('\n');
        return text && <div key={position} role="status" className={styles.subtitles}
            data-area={area} data-position={position} style={{ fontSize: settings.fontSize }}>
            <span>{text}</span>
        </div>;
    })}</>;
};
