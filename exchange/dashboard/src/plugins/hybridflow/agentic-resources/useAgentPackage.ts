import { useCallback, useEffect, useRef, useState } from 'react';
import type { ResourceClient } from './Client';
import type { AgentDto, AgentRemoteDto, AgentVersionDto } from './types';

export function useAgentPackage(client: ResourceClient | null, agent: AgentDto | undefined) {
    const id = agent?.id;
    const [versions, setVersions] = useState<AgentVersionDto[]>([]);
    const [versionsError, setVersionsError] = useState('');
    const versionRead = useRef(0);
    const [checkingRemote, setCheckingRemote] = useState(!!id);
    const [remote, setRemote] = useState<AgentRemoteDto | null>(null);
    const remoteRead = useRef(0);
    const remotePending = useRef(false);

    const readVersions = useCallback(async () => {
        if (!client || !id) return;
        const read = ++versionRead.current;
        try {
            const list = await client.agentVersions(id);
            if (read === versionRead.current) {
                setVersions(list);
                setVersionsError('');
            }
        } catch (cause) {
            if (read === versionRead.current) setVersionsError(cause instanceof Error ? cause.message : String(cause));
        }
    }, [client, id]);
    useEffect(() => {
        void readVersions();
        window.addEventListener('focus', readVersions);
        return () => {
            window.removeEventListener('focus', readVersions);
            versionRead.current++;
        };
    }, [readVersions, agent?.published?.commit, agent?.published?.version]);

    const clearPackageProblem = async (commit: string) => {
        if (!client || !id) return;
        await client.clearPackageProblem(id, commit);
        setVersions(list => list.map(version => version.commit === commit && version.packageProblem?.recorded
            ? { ...version, packageProblem: undefined } : version));
        await readVersions();
    };

    const readRemote = useCallback(async (reset = false) => {
        if (!client || !id) return;
        const read = ++remoteRead.current;
        remotePending.current = true;
        if (reset) setRemote(null);
        setCheckingRemote(true);
        try {
            const state = await client.agentRemote(id);
            if (read === remoteRead.current) setRemote(state);
        } catch (cause) {
            if (read === remoteRead.current) setRemote({
                hasRemote: false, behind: 0, problem: cause instanceof Error ? cause.message : String(cause),
            });
        } finally {
            if (read === remoteRead.current) {
                remotePending.current = false;
                setCheckingRemote(false);
            }
        }
    }, [client, id]);

    useEffect(() => {
        if (!client || !id || agent?.path) return;
        void readRemote(true);
        const timer = setInterval(() => { if (!remotePending.current) void readRemote(); }, 30000);
        return () => {
            clearInterval(timer);
            remoteRead.current++;
            remotePending.current = false;
        };
    }, [client, id, agent?.path, readRemote]);

    return { versions, versionsError, readVersions, clearPackageProblem, remote, checkingRemote, readRemote };
}
