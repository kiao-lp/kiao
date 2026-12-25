import { WorkerError, type FileDto, type WorkerClient } from 'kiao-worker';
import { type Source, sourcePath } from '../architectureFile';
import { comparableCoverage, readArchitecture, withMetrics, type Architecture } from './model';

type Reader = Pick<WorkerClient, 'listFiles' | 'getFileMetadata' | 'getFileText'>;
const parent = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
export const dateLabel = (time: number) => new Date(time).toLocaleString();

export function pathsFor(source: Source) {
    const isDefinition = /(^|\/)architecture\.json$/.test(source.path);
    const report = isDefinition ? parent(source.path) + 'dist/architecture/report.json' : source.path;
    const standard = /(^|\/)dist\/architecture(?:-with-tests)?\/report\.json$/.exec(report);
    const definition = isDefinition ? source.path : sourcePath(source.definition ?? '') ||
        (standard ? report.slice(0, report.lastIndexOf('dist/')) + 'architecture.json' : '');
    return { report, definition, folder: parent(report), root: parent(definition || report), metrics: sourcePath(source.metrics ?? '') };
}

async function optional<T>(request: Promise<T>) {
    try { return await request; }
    catch (cause) {
        if (cause instanceof WorkerError && cause.response.status === 404) return undefined;
        throw cause;
    }
}

type Snapshot = { path: string; time: number; label: string };
export type Project = ReturnType<typeof pathsFor> & {
    current?: FileDto;
    declared?: FileDto;
    pending: boolean;
    history: Snapshot[];
    signature: string;
};

export async function inspect(client: Reader, source: Source): Promise<Project> {
    const paths = pathsFor(source);
    const { folder, report, definition, metrics } = paths;
    const [files, declared, additional] = await Promise.all([
        optional(client.listFiles(folder.replace(/\/$/, ''))),
        definition ? optional(client.getFileMetadata(definition)) : undefined,
        metrics ? optional(client.getFileMetadata(metrics)) : undefined,
    ]);
    const current = files?.find(file => file.path === report && !file.isDirectory);
    const pending = !!files?.some(file => file.path === folder + 'evaluation-pending');
    const hasHistory = report === folder + 'report.json' && files?.some(file => file.path === folder + 'history' && file.isDirectory);
    const archived = hasHistory ? await optional(client.listFiles(folder + 'history')) : [];
    const history = (archived ?? []).flatMap(file => {
        const match = /\/report-(\d{13})\.json$/.exec(file.path);
        if (!match || file.isDirectory) return [];
        const time = Number(match[1]);
        return [{ path: file.path, time, label: dateLabel(time) }];
    }).sort((a, b) => b.time - a.time);
    const stamp = (file?: FileDto) => file && [file.lastModified, file.size];
    const signature = JSON.stringify([stamp(current), stamp(declared), stamp(additional), pending, history]);
    return { ...paths, current, declared, pending, history, signature };
}

export type Loaded = { model?: Architecture; notice?: string; error?: string };

export async function readSnapshot(client: Reader, project: Project, choice: string): Promise<Loaded> {
    const { definition, report, declared, current, metrics } = project;
    const live = choice === 'latest';
    const config = choice === 'definition' || (live && !current && !!declared);
    const path = config ? definition : live ? report : choice;
    if (live && !current && !declared) return { error: 'No evaluation found. Check the source path or run the project’s conformance check.' };
    const read = async (file: string): Promise<unknown> => JSON.parse(await client.getFileText(file, { cache: 'no-store' }));
    let model;
    try {
        model = readArchitecture(await read(path), config);
    } catch {
        return { error: 'Could not open ' + path + '. Check the file and its version, then try again.' };
    }
    const notices: string[] = [];
    if (config) notices.push((live ? 'No report yet. ' : '') + 'Definition only. Catalogue entries and measurements require an evaluation.');
    if (live && project.pending) notices.push('A newer check has not published a report. Check its progress or rerun it.');
    if (live && current && declared && declared.lastModified > current.lastModified)
        notices.push('The definition is newer than this report. Rerun the check to verify the changes.');
    if (!config && !live) notices.push('Archived evaluation. Source links open the current files.');
    if (!live && model.testCoverage && current) {
        try {
            const latest = readArchitecture(await read(report)).testCoverage;
            if (!latest || !comparableCoverage(model.testCoverage, latest))
                notices.push('Coverage scopes differ or a run failed. Check the suites and denominators before comparing percentages.');
        } catch {
            notices.push('The latest report could not be read. Reload the sources before comparing coverage.');
        }
    }
    if (metrics && live && !config) {
        try { model = withMetrics(model, await read(metrics)); }
        catch { notices.push('Additional metrics unavailable. Verify the path, input digest and metric names.'); }
    }
    return { model, notice: notices.join(' ') };
}
