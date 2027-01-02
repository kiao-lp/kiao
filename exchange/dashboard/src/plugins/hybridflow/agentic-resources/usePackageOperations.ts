import { useCallback, useRef, useState } from 'react';
import type { ReleaseBump } from './release';
import type { RepositoryOperation } from './types';

export const operationErrors = {
    publish: 'Could not publish the package',
    pull: 'Could not pull the package',
    push: 'Could not push the package',
    install: 'Could not install draft dependencies',
    dependencies: 'Could not update dependencies',
    add: 'Could not add the resource',
    rename: 'Could not rename the resource',
    delete: 'Could not delete the resource',
    navigate: 'Could not switch views',
};

type Operation = RepositoryOperation | 'dependencies' | 'add' | 'rename' | 'delete' | 'navigate';

export function usePackageOperations(flush: () => Promise<boolean>) {
    const [active, setActive] = useState<{ operation: Operation; bump?: ReleaseBump } | null>(null);
    const [error, setError] = useState<{ operation: Operation; detail: string } | null>(null);
    const running = useRef(false);
    const flushPending = useRef(flush);
    flushPending.current = flush;

    const run = useCallback(async (operation: Operation, execute: () => unknown | Promise<unknown>, bump?: ReleaseBump) => {
        if (running.current) return false;
        running.current = true;
        setActive({ operation, bump });
        setError(null);
        try {
            if (!await flushPending.current()) return false;
            await execute();
            return true;
        } catch (cause) {
            setError({ operation, detail: cause instanceof Error ? cause.message : String(cause) });
            return false;
        } finally {
            running.current = false;
            setActive(null);
        }
    }, []);

    return { active, busy: active !== null, error, dismissError: () => setError(null), run, flush };
}
