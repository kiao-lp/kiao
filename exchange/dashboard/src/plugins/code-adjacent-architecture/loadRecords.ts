import type { WorkerClient } from 'kiao-worker';
import type { Register } from './constants';
import { type ArchitectureRecord, type Source, displayNameOf, parseDecision, parseRegister } from './architectureFile';

type Reader = Pick<WorkerClient, 'listFiles' | 'getFileText'>;

export async function loadRecords(client: Reader, kind: Register['key'], sources: Source[]) {
    const unreadable: string[] = [];
    async function read(source: Source, path: string): Promise<ArchitectureRecord[]> {
        try {
            const text = await client.getFileText(path);
            if (kind !== 'decisions') return parseRegister(kind, source, text);
            const decision = text && parseDecision(path, displayNameOf(source), text);
            return decision ? [decision] : [];
        } catch {
            unreadable.push(path);
            return [];
        }
    }

    const groups = await Promise.all(sources.map(async source => {
        if (kind !== 'decisions') return read(source, source.path);
        try {
            const files = await client.listFiles(source.path);
            const markdown = files.filter(file => !file.isDirectory && /\.md$/i.test(file.path));
            return (await Promise.all(markdown.map(file => read(source, file.path)))).flat();
        } catch {
            unreadable.push(source.path);
            return [];
        }
    }));
    return { records: groups.flat(), unreadable };
}
