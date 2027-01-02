
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { HarnessChainRunNotice, HarnessChainRun } from 'kiao-worker';
import { useWorkerClient, useDashboardConfig, message, notification } from '@kiao-dashboard-core';
import { localizeNoticeDateTimes } from '@kiao-dashboard-kit/date-time';
import { useChatSocketContext } from './ChatSocket-ctx';
import { useResourceClient } from '../agentic-resources/Client-ctx';
import type { ResourceClient } from '../agentic-resources/Client';
import { PreparePublication } from '../agentic-resources/components/PreparePublication';

type RunLocation = Pick<HarnessChainRun, 'boardId' | 'path' | 'flowNodeId'>;

interface PlayRequest extends RunLocation {
    name: string;
    afterPredecessor?: boolean;
    predecessorId?: string;
    containerProfile?: string;
}

type PrepareLaunch = () => Promise<boolean>;

const locationKey = ({ boardId, path, flowNodeId }: RunLocation): string => JSON.stringify([boardId ?? path, flowNodeId]);

export interface ChatChainRunsValue {

    runs: HarnessChainRun[];

    isStarting: (location: RunLocation) => boolean;

    play: (request: PlayRequest, prepare?: PrepareLaunch) => Promise<void>;

    stop: (runId: string) => void;

    resume: (runId: string, prepare?: PrepareLaunch) => Promise<void>;

    restart: (runId: string) => void;

    forget: (runId: string) => void;
}

const ChatChainRunsContext = createContext<ChatChainRunsValue | null>(null);

export const useChatChainRuns = (): ChatChainRunsValue => {
    const ctx = useContext(ChatChainRunsContext);
    if (!ctx) throw new Error('useChatChainRuns must be used within a ChatChainRunsProvider');
    return ctx;
};

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** What a notice is said as. */
const say = (notice: HarnessChainRunNotice, resources: ResourceClient | null) => {
    const words = localizeNoticeDateTimes(notice.text);
    const text = notice.chainRun ? `${notice.chainRun} — ${words}` : words;
    if (notice.code === 'agent_package_unavailable' || notice.package) notification.error({
        title: notice.package ? `Could not start the task with ${notice.package.label}` : 'Could not prepare the task’s agent package',
        description: text,
        actions: notice.package && resources ? <PreparePublication client={resources} target={notice.package} /> : undefined,
    });
    else if (notice.level === 'error') message.error(text);
    else if (notice.level === 'warning') message.warning(text);
    else message.info(text);
};

export const ChatChainRunsProvider: React.FC<{ children?: ReactNode }> = ({ children }) => {
    const client = useWorkerClient();
    const resources = useResourceClient();
    const { chatEnabled } = useDashboardConfig();
    const { onChainRun, onHello } = useChatSocketContext();
    const [runs, setRuns] = useState<HarnessChainRun[]>([]);
    const snapshotRevision = useRef(0);
    const launches = useRef(new Set<string>());
    const [starting, setStarting] = useState<ReadonlySet<string>>(() => new Set());

    const isStarting = useCallback((location: RunLocation) => starting.has(locationKey(location))
        || starting.has(locationKey({ ...location, boardId: undefined })), [starting]);

    const observeRuns = useCallback((snapshot: HarnessChainRun[]) => {
        snapshotRevision.current++;
        setRuns(snapshot);
    }, []);

    const watching = chatEnabled;

    useEffect(() => {
        if (!watching) return;
        return onChainRun(frame => {
            observeRuns(frame.runs ?? []);
            if (frame.notice) say(frame.notice, resources);
        });
    }, [watching, onChainRun, observeRuns, resources]);

    useEffect(() => {
        if (!watching) return;
        return onHello(hello => observeRuns(hello.chainRuns ?? []));
    }, [watching, onHello, observeRuns]);

    useEffect(() => {
        if (!watching) return;
        let dropped = false;
        const revision = snapshotRevision.current;
        client.getChainRuns()
            .then(current => {
                if (!dropped && revision === snapshotRevision.current) setRuns(current);
            })
            .catch(error => console.error('Failed to read the chain runs', error));
        return () => { dropped = true; };
    }, [watching, client]);

    const launch = useCallback(async (
        location: RunLocation | undefined,
        prepare: PrepareLaunch | undefined,
        send: () => Promise<HarnessChainRun | null>,
        failure: string,
        suspended?: HarnessChainRun,
    ) => {
        const key = location && locationKey(location);
        if (key) {
            if (launches.current.has(key)) return;
            launches.current.add(key);
            setStarting(new Set(launches.current));
        }

        try {
            if (prepare && !await prepare()) return;
            const accepted = await send();
            if (!accepted) return;
            // The HTTP reply can arrive before the socket. Keep a run the socket has already updated.
            snapshotRevision.current++;
            setRuns(current => {
                const existing = current.find(run => run.id === accepted.id);
                if (existing && existing === suspended) return current.map(run => run === existing ? accepted : run);
                if (existing || suspended?.id === accepted.id) return current;
                return [...current, accepted];
            });
        } catch (error) {
            message.error(`${failure}: ${errorText(error)}`);
        } finally {
            if (key) {
                launches.current.delete(key);
                setStarting(new Set(launches.current));
            }
        }
    }, []);

    const play = useCallback((request: PlayRequest, prepare?: PrepareLaunch) => {
        const { path, flowNodeId, name, afterPredecessor, predecessorId, containerProfile } = request;
        // Predecessor arrivals can legitimately queue several activations at an exclusive gateway.
        const location = afterPredecessor || predecessorId ? undefined : request;
        return launch(location, prepare,
            () => client.playChainRun(path, flowNodeId, name, afterPredecessor, predecessorId, containerProfile),
            'The flow node could not be played');
    }, [client, launch]);

    const stop = useCallback((runId: string) => {
        client.stopChainRun(runId)
            .catch(error => message.error(`The play could not be stopped: ${errorText(error)}`));
    }, [client]);

    const resume = useCallback((runId: string, prepare?: PrepareLaunch) => {
        const run = runs.find(run => run.id === runId);
        return launch(run, prepare, () => client.resumeChainRun(runId, true), 'The play could not be resumed', run);
    }, [client, launch, runs]);

    const restart = useCallback((runId: string) => {
        client.restartChainRun(runId)
            .catch(error => message.error(`The chain run could not be restarted: ${errorText(error)}`));
    }, [client]);

    const forget = useCallback((runId: string) => {
        client.forgetChainRun(runId)
            .catch(error => message.error(`The chain run could not be dropped: ${errorText(error)}`));
    }, [client]);

    const value = useMemo<ChatChainRunsValue>(
        () => ({ runs, isStarting, play, stop, resume, restart, forget }),
        [runs, isStarting, play, stop, resume, restart, forget],
    );

    return <ChatChainRunsContext.Provider value={value}>{children}</ChatChainRunsContext.Provider>;
};
