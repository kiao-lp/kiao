import { WorkerError, errorText } from './client-error';
import type {
    ActionDescriptor, ActionResult, CopyBatchRequest, CopyResult, DeduplicateResult, DiskUsage, Document,
    FileDto, FileOptimizations, GitBranches, GitIdentity, GitResult, GitStatus, LinkFixReport, MoveBatchRequest,
    ReindexResult, ScopeResponse, SearchResponse, StagingArea, StoreInfo, UnzipResult, ZipResult,
} from './types';
import type { MediaJob, MediaSegment } from './media-types';

export interface FileTextSnapshot {
    text: string;
    revision: string;
}

/**
 * The `folder` query parameter every Git endpoint takes, left out entirely when the caller means
 * the store as a whole — an empty parameter and an absent one mean the same thing to the service,
 * and leaving it out keeps the request URL of a store-wide call unchanged.
 */
const gitFolder = (folder?: string): Record<string, string> => (folder ? { folder } : {});

// The worker sends one ZIP name, optionally followed by its UTF-8 spelling.
// Bound the work before decoding and ignore numbered continuations.
function downloadFilename(header: string | null): string | undefined {
    if (!header || header.length > 4096) return;
    const usable = (name?: string) => name && name !== '.' && name !== '..' && !/[/\\\x00-\x1f\x7f]/.test(name);
    const extended = /;\s*filename\*=utf-8'[^';]*'([^;"\s]+)$/i.exec(header)?.[1];
    if (extended) {
        try {
            const name = decodeURIComponent(extended);
            if (usable(name)) return name;
        } catch {
            // Invalid escapes or UTF-8 leave the fallback filename in effect.
        }
    }
    const plain = /;\s*filename=(?:"((?:[^"\\]|\\.)*)"|([^;"\s]+))/i.exec(header);
    const name = plain?.[1]?.replace(/\\(["\\])/g, '$1') || plain?.[2];
    return usable(name) ? name : undefined;
}

export class DcmsClient {
    private baseUrl: string;
    protected fetch: typeof fetch;
    private getHeaders?: () => Promise<Record<string, string>> | Record<string, string>;

    constructor(baseUrl: string, customFetch?: typeof fetch, getHeaders?: () => Promise<Record<string, string>> | Record<string, string>) {
        this.baseUrl = baseUrl.replace(/\/$/, "");
        this.fetch = customFetch || window.fetch.bind(window);
        this.getHeaders = getHeaders;
    }

    protected getUrl(path: string, params: Record<string, string> = {}): string {
        const url = new URL(`${this.baseUrl}${path}`);
        Object.entries(params).forEach(([key, value]) => {
            if (value !== undefined && value !== null) {
                url.searchParams.append(key, value);
            }
        });
        return url.toString();
    }

    async listFiles(path: string): Promise<FileDto[]> {
        const response = await this.fetch(this.getUrl('/list', { path }), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`List files failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async getFileText(path: string, options?: Pick<RequestInit, 'cache'>): Promise<string> {
        const response = await this.fetch(this.getUrl('/getFile', { path }), options);
        if (!response.ok) throw new WorkerError(`Get file failed: ${response.statusText}`, response.status, response.statusText);
        return response.text();
    }

    /** Bytes and revision from the same read. Binary consumers can stream the response. */
    async getFileSnapshot(path: string, method: 'GET' | 'HEAD' = 'GET'): Promise<{ response: Response; revision: string }> {
        const response = await this.fetch(this.getUrl('/getFile', { path, revision: '1' }), { method, cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get file failed: ${response.statusText}`, response.status, response.statusText);
        const revision = response.headers.get('ETag');
        if (!revision) throw new Error('The worker did not return a file revision. Conditional editing requires an updated worker.');
        return { response, revision };
    }

    async getFileTextSnapshot(path: string): Promise<FileTextSnapshot> {
        const { response, revision } = await this.getFileSnapshot(path);
        return { text: await response.text(), revision };
    }

    async getFileJson<T>(path: string, options?: Pick<RequestInit, 'cache'>): Promise<T> {
        const response = await this.fetch(this.getUrl('/getFile', { path }), options);
        if (!response.ok) throw new WorkerError(`Get file json failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async getFileBlob(path: string): Promise<Blob> {
        const response = await this.fetch(this.getUrl('/getFile', { path }));
        if (!response.ok) throw new WorkerError(`Get file blob failed: ${response.statusText}`, response.status, response.statusText);
        return response.blob();
    }

    async getFileResponse(path: string): Promise<Response> {
        const response = await this.fetch(this.getUrl('/getFile', { path }));
        if (!response.ok) throw new WorkerError(`Get file response failed: ${response.statusText}`, response.status, response.statusText);
        return response;
    }

    async getFileMetadata(path: string): Promise<FileDto> {
        const response = await this.fetch(this.getUrl('/info', { path }));
        if (!response.ok) throw new WorkerError(`Get file metadata failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async createFolder(path: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/createFolder', { path }), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Create folder failed: ${response.statusText}`, response.status, response.statusText);
    }

    /**
     * Everything under each of `paths`, in one round trip — what removing them would take with it.
     *
     * A client must never walk the store itself to answer that: one request per directory is
     * thousands of round trips on a folder holding a `node_modules`, paid before the user has even
     * confirmed. The server walks once and stops at its cap, so a huge scope comes back as a prefix
     * plus `truncated` rather than as an enumeration neither end can use.
     *
     * A path that is not there contributes nothing, exactly as deleting it succeeds.
     */
    async listRecursive(paths: string[]): Promise<ScopeResponse> {
        const url = new URL(`${this.baseUrl}/listRecursive`);
        paths.forEach(p => url.searchParams.append('path', p)); // repeated, so a selection is one request
        const response = await this.fetch(url.toString(), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Recursive list failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async delete(path: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/delete', { path }), { method: 'DELETE' });
        if (!response.ok) throw new WorkerError(`Delete failed: ${response.statusText}`, response.status, response.statusText);
    }

    async deleteBatch(paths: string[]): Promise<LinkFixReport[]> {
        const response = await this.fetch(this.getUrl('/deleteBatch'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths }),
        });
        if (!response.ok) throw new WorkerError(`Delete batch failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async rename(path: string, newPath: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/rename', { path, newPath }), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Rename failed: ${response.statusText}`, response.status, response.statusText);
    }

    async moveBatch(pathsOrRequest: string[] | MoveBatchRequest, targetFolder?: string): Promise<LinkFixReport[]> {
        let payload: MoveBatchRequest;
        if (Array.isArray(pathsOrRequest)) {
            payload = { paths: pathsOrRequest, targetFolder };
        } else {
            payload = pathsOrRequest;
        }
        const response = await this.fetch(this.getUrl('/moveBatch'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!response.ok) throw new WorkerError(`Move batch failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Copies whole entries server-side — a file with its subsidiaries, or a directory with
     * everything under it — in one round trip. The service resolves name clashes with a
     * " (copy)" suffix and never overwrites, so the returned `to` is where each entry landed.
     * Copying a folder into itself is refused with a 400 rather than recursing forever.
     */
    async copyBatch(pathsOrRequest: string[] | CopyBatchRequest, targetFolder?: string): Promise<CopyResult[]> {
        let payload: CopyBatchRequest;
        if (Array.isArray(pathsOrRequest)) {
            payload = { paths: pathsOrRequest, targetFolder };
        } else {
            payload = pathsOrRequest;
        }
        const response = await this.fetch(this.getUrl('/copyBatch'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!response.ok) throw new WorkerError(`Copy batch failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    private putFile(path: string, content: Blob | string, headers?: Record<string, string>): Promise<Response> {
        const formData = new FormData();
        const filename = path.split('/').pop() || 'file';
        const blob = typeof content === 'string' ? new Blob([content]) : content;
        formData.append('file', blob, content instanceof File ? content.name : filename);
        return this.fetch(this.getUrl('/update', { path }), { method: 'PUT', body: formData, headers });
    }

    async update(path: string, content: Blob | File | string, options: { filename?: string, headers?: Record<string, string> } = {}): Promise<void> {
        const response = await this.putFile(path, content, options.headers);

        // Handling the fallback logic: if update fails (404/500), try upload
        if (response.status === 404 || response.status === 500) {
            // For upload, we need the PARENT path
            const parentPath = path.substring(0, path.lastIndexOf('/'));
            const filename = path.split('/').pop() || 'file';
            await this.upload(parentPath, content, { filename, headers: options.headers });
            return;
        }

        if (!response.ok) throw new WorkerError(`Update failed: ${response.statusText}`, response.status, response.statusText);
    }

    /** Replace an existing snapshot. A conflict (412) never falls back to upload. */
    async updateFileIfMatch(path: string, content: string, revision: string): Promise<string> {
        if (!revision) throw new Error('A file revision is required for this update.');
        const response = await this.putFile(path, content, { 'If-Match': revision });
        if (!response.ok) {
            throw new WorkerError(await response.text() || `Update failed: ${response.statusText}`, response.status, response.statusText);
        }
        const next = response.headers.get('ETag');
        if (!next) throw new Error('The worker did not return the updated file revision. Reopen the document before editing again.');
        return next;
    }

    async upload(parentPath: string, content: Blob | File | string, options: { filename?: string, headers?: Record<string, string>, onProgress?: (e: ProgressEvent) => void } = {}): Promise<void> {
        const formData = new FormData();
        formData.append('path', parentPath);

        const finalFilename = options.filename || (content instanceof File ? (content as File).name : 'file');

        if (content instanceof File) {
            formData.append('file', content);
        } else if (content instanceof Blob) {
            formData.append('file', content, finalFilename);
        } else {
            formData.append('file', new Blob([content]), finalFilename);
        }

        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', this.getUrl('/upload'));

            const applyHeaders = async () => {
                const defaultHeaders = this.getHeaders ? await this.getHeaders() : {};
                const finalHeaders = { ...defaultHeaders, ...options.headers };

                Object.entries(finalHeaders).forEach(([key, value]) => {
                    xhr.setRequestHeader(key, value);
                });
            };

            applyHeaders().then(() => {
                if (options.onProgress) {
                    xhr.upload.addEventListener('progress', options.onProgress);
                }

                xhr.onload = () => {
                    if (xhr.status >= 200 && xhr.status < 300) {
                        resolve();
                    } else {
                        reject(new WorkerError(`Upload failed: ${xhr.statusText}`, xhr.status, xhr.statusText));
                    }
                };

                xhr.onerror = () => reject(new WorkerError("Upload network error", 0, "Network Error"));

                xhr.send(formData);
            }).catch(reject);
        });
    }

    /**
     * Searches under a directory. `query` is a small language rather than a plain string — see
     * docs/solution-design/protocol.md:
     *
     *   `mot1 mot2`   both words anywhere in the file, ignoring case
     *   `"Exact Text"` that text, exact case (`\"` escapes a quote)
     *   `/re[gG]ex/`  an RE2 regular expression, `/re/i` to ignore case
     *   `-terme`      the file must not contain it
     *
     * Conditions are ANDed at file level, so they may match on different lines, and each is tried
     * against the file's name as well as its content. Use {@link quoteSearchTerm} to pass a literal
     * string through safely.
     */
    async search(directoryPath: string, query: string): Promise<SearchResponse> {
        const response = await this.fetch(this.getUrl('/search', { path: directoryPath, query }));
        if (!response.ok) {
            // A 4xx body is user-facing copy explaining what is wrong with the query (see
            // worker/errors.go), so it is worth far more than the status reason.
            const detail = (await response.text().catch(() => '')).trim();
            throw new WorkerError(detail || `Search failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * Converts the documents at or under these paths into their sibling index (`.index.md`,
     * `.index.csv`), so search can read them and a person can open what they say.
     *
     * Search already does this on its own for anything missing or out of date. Asking here is for
     * the two things it will not do: convert a whole folder now rather than on the next search,
     * and rewrite an index that is current but in a format an older service wrote. Neither ever
     * touches an index somebody edited by hand — delete it to ask for that.
     *
     * A document that fails to convert is reported in `failed` and does not fail the request; only
     * a path outside the store does (400).
     */
    async reindex(paths: string[]): Promise<ReindexResult> {
        const response = await this.fetch(this.getUrl('/reindex'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths }),
        });
        if (!response.ok) {
            const detail = (await response.text().catch(() => '')).trim();
            throw new WorkerError(detail || `Reindex failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * Opens a staging area: the directory an upload lands in before anybody has said what to keep.
     *
     * Nothing about where the files will end up is said here, because that is precisely what has
     * not been decided yet. What comes back is a store path like any other — write into it with
     * {@link upload}, convert it with {@link reindex}, import out of it with {@link moveBatch} —
     * except that no listing shows it and git ignores it.
     *
     * Opening one also sweeps the areas an earlier upload never came back to answer for, so an
     * abandoned review costs a store nothing beyond the next upload.
     */
    async createStaging(): Promise<StagingArea> {
        const response = await this.fetch(this.getUrl('/staging'), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Create staging failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Throws a staging area away with everything still in it — which is how the review's "delete"
     * decision is carried out, and what answers Cancel: a file nobody imported is a file still
     * sitting there.
     *
     * The service refuses any path that is not one of the directories {@link createStaging} minted
     * (400), so this recursive delete can never be aimed at the store.
     */
    async discardStaging(path: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/staging', { path }), { method: 'DELETE' });
        if (!response.ok) throw new WorkerError(`Discard staging failed: ${response.statusText}`, response.status, response.statusText);
    }

    /** Creates a ZIP beside a folder, preserving any existing archive. */
    async createZip(path: string): Promise<ZipResult> {
        const response = await this.fetch(this.getUrl('/zip', { path }), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Create ZIP failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Extracts the archive at `path` into its own folder. The structure inside is preserved and
     * files that already exist are overwritten. With `deleteArchive` the archive itself is removed
     * once its contents are out.
     */
    async unzip(path: string, deleteArchive = false): Promise<UnzipResult> {
        const params: Record<string, string> = deleteArchive ? { path, deleteArchive: 'true' } : { path };
        const response = await this.fetch(this.getUrl('/unzip', params), { method: 'POST' });
        if (!response.ok) {
            const said = (await response.text().catch(() => '')).trim();
            throw new WorkerError(said || `Unzip failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * What the store under `path` is carrying that it need not be: the files stored more than once,
     * and the biggest ones. `path` defaults to the DCMS root.
     *
     * **Slow by design.** The server walks the store and reads the candidates it must read to be
     * sure two files are the same, so this is a call a person makes by opening a panel, never one a
     * client makes on its own. It honours the store's `.kiao-files` declaration, so a dependency
     * tree or a network mount is not walked and its copies are not reported.
     */
    async getFileOptimizations(path: string = ''): Promise<FileOptimizations> {
        const response = await this.fetch(this.getUrl('/fileOptimizations', { path }), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`File optimizations failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Reduce identical files to the one at `target`, repairing every reference to the ones that go.
     *
     * The server re-reads the files before it touches anything: a scan minutes old is not licence to
     * destroy. It answers `409` — with a sentence saying which — when they are no longer identical,
     * or when `target` has since been taken by a file that is not one of them. That sentence is the
     * error's message here, because it is the only thing the user can act on.
     */
    async deduplicate(paths: string[], target: string): Promise<DeduplicateResult> {
        const response = await this.fetch(this.getUrl('/deduplicate'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths, target }),
        });
        if (!response.ok) {
            const said = (await response.text().catch(() => '')).trim();
            throw new WorkerError(said || `Deduplicate failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    async getDiskUsage(): Promise<DiskUsage> {
        const response = await this.fetch(this.getUrl('/diskUsage'));
        if (!response.ok) throw new WorkerError(`Get disk usage failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async getStoreInfo(): Promise<StoreInfo> {
        const response = await this.fetch(this.getUrl('/storeInfo'));
        if (!response.ok) throw new WorkerError(`Get store info failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async getDocument<T>(path: string): Promise<Document<T>> {
        const doc = await this.getFileJson<Document<T>>(path);
        // Backfill timestamps if missing
        if (!doc.createdAt) {
            doc.createdAt = new Date().toISOString();
        }
        if (!doc.updatedAt) {
            doc.updatedAt = new Date().toISOString();
        }
        return doc;
    }

    async saveDocument<T>(path: string, doc: Document<T>): Promise<void> {
        // Ensure creation date is set
        if (!doc.createdAt) {
            doc.createdAt = new Date().toISOString();
        }
        // Always update modification date on save
        doc.updatedAt = new Date().toISOString();
        await this.saveJson(path, doc);
    }

    async saveJson<T>(path: string, content: T, options: { headers?: Record<string, string> } = {}): Promise<void> {
        const jsonContent = JSON.stringify(content, null, 2);
        const blob = new Blob([jsonContent], { type: 'application/json' });
        await this.update(path, blob, { headers: options.headers });
    }

    async download(path: string, options: { filename?: string } = {}): Promise<void> {
        const response = await this.getFileResponse(path);
        const blob = await response.blob();

        const filename = options.filename || downloadFilename(response.headers.get('Content-Disposition'))
            || path.split('/').pop() || 'download';

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
    }

    async getDownloadUrl(path: string): Promise<string> {
        const url = this.getUrl('/getFile', { path });
        const headers = this.getHeaders ? await this.getHeaders() : {};
        const authHeader = headers['Authorization'];

        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.substring(7);
            const urlObj = new URL(url);
            urlObj.searchParams.append('access_token', token);
            return urlObj.toString();
        }
        return url;
    }

    // ── Configuration documents ───────────────────────────────────────────────

    /**
     * A configuration document — Dashboard' feature flags, its remembered view state — read from the
     * worker state directory rather than from the managed file tree. These used to be two
     * files in the store, fetched through `getFileJson`, which put machine configuration in the file
     * tree, in `git status` and in anything the user published.
     *
     * A document that was never written throws a {@link WorkerError} with status 404, which is
     * how a caller recognises a first run and seeds its defaults. The name is one the service
     * allow-lists; anything else is a 404 too.
     */
    async getConfigJson<T>(name: string): Promise<T> {
        const response = await this.fetch(this.getUrl(`/config/${encodeURIComponent(name)}`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get config document failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** Replaces a configuration document wholesale. */
    async saveConfigJson<T>(name: string, content: T): Promise<void> {
        const response = await this.fetch(this.getUrl(`/config/${encodeURIComponent(name)}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(content, null, 2),
        });
        if (!response.ok) throw new WorkerError(`Save config document failed: ${response.statusText}`, response.status, response.statusText);
    }

    // ── Git (Source Control) ──────────────────────────────────────────────────
    //
    // Repository operations take a folder of the store, and answer for the repository that
    // folder belongs to — the store's own unless the folder sits inside a repository of its own.
    // The paths a call reports and the paths it accepts are relative to that repository's top
    // level, so a caller must pass the same folder to the whole sequence of calls it makes.
    // Omitting it is the DCMS root, which is what a caller that means the store as a whole wants.

    async gitIdentity(): Promise<GitIdentity> {
        const response = await this.fetch(this.getUrl('/git/config'), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError('Could not load Git configuration.', response.status, response.statusText);
        return response.json();
    }

    async saveGitIdentity(identity: GitIdentity): Promise<GitIdentity> {
        const response = await this.fetch(this.getUrl('/git/config'), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(identity),
        });
        if (!response.ok) {
            const detail = response.status === 400 ? (await response.text()).trim() : '';
            throw new WorkerError(detail || 'Could not save Git configuration.', response.status, response.statusText);
        }
        return response.json();
    }

    async gitStatus(folder?: string): Promise<GitStatus> {
        const response = await this.fetch(this.getUrl('/git/status', gitFolder(folder)), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Git status failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async gitFetch(folder?: string): Promise<GitStatus> {
        const response = await this.fetch(this.getUrl('/git/fetch', gitFolder(folder)), { method: 'POST', cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Git fetch failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** The branches the repository offers to switch to: every local one, then the remote-only ones. */
    async gitBranches(folder?: string): Promise<GitBranches> {
        const response = await this.fetch(this.getUrl('/git/branches', gitFolder(folder)), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Git branches failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Switches the working tree to another branch. A remote-only name ("origin/x") creates the
     * local branch that tracks it. Git refuses a switch that would drop uncommitted work, and that
     * refusal comes back as an unsuccessful result rather than as an error.
     */
    gitCheckout(branch: string, folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/checkout', { branch }, folder);
    }

    /**
     * Starts a new branch at HEAD and switches to it. An invalid or already-taken name comes back
     * as an unsuccessful result rather than as an error.
     */
    gitCreateBranch(branch: string, folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/createBranch', { branch }, folder);
    }

    private async gitAction(endpoint: string, path: string, folder?: string): Promise<GitResult> {
        const response = await this.fetch(this.getUrl(endpoint, { path, ...gitFolder(folder) }), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Git ${endpoint} failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** The POST-a-JSON-body shape every git endpoint that carries more than a path shares. */
    private async gitJsonAction(endpoint: string, body: unknown, folder?: string): Promise<GitResult> {
        const response = await this.fetch(this.getUrl(endpoint, gitFolder(folder)), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!response.ok) throw new WorkerError(`Git ${endpoint} failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    gitStage(path: string, folder?: string): Promise<GitResult> {
        return this.gitAction('/git/stage', path, folder);
    }

    gitUnstage(path: string, folder?: string): Promise<GitResult> {
        return this.gitAction('/git/unstage', path, folder);
    }

    /** Stages every path in one request; the service runs a single `git add`. */
    gitStageBatch(paths: string[], folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/stageBatch', { paths }, folder);
    }

    /** Unstages every path in one request; the service runs a single command. */
    gitUnstageBatch(paths: string[], folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/unstageBatch', { paths }, folder);
    }

    /**
     * The tree-wide actions: no paths go over the wire, the service resolves the file set itself —
     * one request whatever the size of the tree. `revertAll` discards every unstaged change and
     * deletes untracked files, leaving the index alone.
     */
    gitStageAll(folder?: string): Promise<GitResult> {
        return this.gitTreeAction('/git/stageAll', folder);
    }

    gitUnstageAll(folder?: string): Promise<GitResult> {
        return this.gitTreeAction('/git/unstageAll', folder);
    }

    gitRevertAll(folder?: string): Promise<GitResult> {
        return this.gitTreeAction('/git/revertAll', folder);
    }

    private async gitTreeAction(endpoint: string, folder?: string): Promise<GitResult> {
        const response = await this.fetch(this.getUrl(endpoint, gitFolder(folder)), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Git ${endpoint} failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    gitRevert(path: string, folder?: string): Promise<GitResult> {
        return this.gitAction('/git/revert', path, folder);
    }

    gitCommit(message: string, amend: boolean = false, folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/commit', { message, amend }, folder);
    }

    async gitPush(folder?: string): Promise<GitResult> {
        const response = await this.fetch(this.getUrl('/git/push', gitFolder(folder)), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Git push failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async gitPull(folder?: string): Promise<GitResult> {
        const response = await this.fetch(this.getUrl('/git/pull', gitFolder(folder)), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Git pull failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Frees the space the repository's history holds: the branch is rewritten as a single root
     * commit and everything then unreachable is pruned. With `pushRemote` the rewrite is
     * force-pushed to the upstream first — without it the remote-tracking ref keeps the old
     * objects alive and little is freed. Minutes of work on a large store; the index and the
     * working tree are left untouched.
     */
    gitConsolidate(message: string, pushRemote: boolean, folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/consolidate', { message, pushRemote }, folder);
    }

    async gitOriginal(path: string, folder?: string): Promise<string> {
        const response = await this.fetch(this.getUrl('/git/original', { path, ...gitFolder(folder) }));
        if (!response.ok) throw new WorkerError(`Git original failed: ${response.statusText}`, response.status, response.statusText);
        return response.text();
    }

    async gitIndex(path: string, folder?: string): Promise<string> {
        const response = await this.fetch(this.getUrl('/git/index', { path, ...gitFolder(folder) }), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Git index failed: ${response.statusText}`, response.status, response.statusText);
        return response.text();
    }

    async gitWorking(path: string, folder?: string): Promise<string> {
        const response = await this.fetch(this.getUrl('/git/working', { path, ...gitFolder(folder) }));
        if (!response.ok) throw new WorkerError(`Git working failed: ${response.statusText}`, response.status, response.statusText);
        return response.text();
    }

    gitSave(path: string, content: string, folder?: string): Promise<GitResult> {
        return this.gitJsonAction('/git/save', { path, content }, folder);
    }

    // ── File actions ──────────────────────────────────────────────────────────

    /**
     * The registered actions: all of them, or only those applying to `path`.
     *
     * A client that builds menus wants the unfiltered list — the descriptors are deployment
     * configuration, so fetching them once and evaluating `appliesTo` locally keeps menu building
     * synchronous. Passing a `path` is for callers that would rather ask than evaluate; an unknown
     * path is a 404.
     */
    async listActions(path?: string): Promise<ActionDescriptor[]> {
        const response = await this.fetch(this.getUrl('/actions', path ? { path } : {}), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`List actions failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Runs an action on a path and waits for its outcome.
     *
     * A refused operation is a normal answer carrying its reason (`{ ok: false, message }`); only a
     * transport failure throws — an unknown action id (404), a path outside the store (400), or a
     * provider that could not be reached (502).
     */
    async runAction(id: string, path: string, params?: Record<string, unknown>): Promise<ActionResult> {
        const response = await this.fetch(this.getUrl('/actions/run'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, path, params: params ?? {} }),
        });
        if (!response.ok) throw new WorkerError(`Run action failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    // ── Media ─────────────────────────────────────────────────────────────────
    //
    // A video's segments saved as files of their own — AV1 and Opus in Matroska, beside the video —
    // by the ffmpeg the service finds, which is the toolbox's `ffmpeg` once it has been installed.

    /**
     * Starts saving each segment of `path` as a file of its own, and answers the job as soon as it
     * is running: poll `getMediaJob` while `state` is `running`. A 424 is a machine with no ffmpeg
     * able to do it — the error carries the service's own sentence, and installing the toolbox's
     * `ffmpeg` is the answer. One save at a time: a second while one runs is a 400.
     */
    async saveMediaSegments(path: string, segments: MediaSegment[]): Promise<MediaJob> {
        const response = await this.fetch(this.getUrl('/media/saveSegments'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, segments }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Saving the segments failed'), response.status, response.statusText);
        return response.json();
    }

    /** One save's state. Only the last save is kept; an older id is a 400. */
    async getMediaJob(id: string): Promise<MediaJob> {
        const response = await this.fetch(this.getUrl(`/media/jobs/${encodeURIComponent(id)}`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Reading the save failed'), response.status, response.statusText);
        return response.json();
    }

    /** Stops a save where it stands: the segments already saved stay, and the one being written goes. */
    async stopMediaJob(id: string): Promise<MediaJob> {
        const response = await this.fetch(this.getUrl(`/media/jobs/${encodeURIComponent(id)}`), { method: 'DELETE' });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Stopping the save failed'), response.status, response.statusText);
        return response.json();
    }}
