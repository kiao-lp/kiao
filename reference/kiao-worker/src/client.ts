import type { ScriptTerminal } from './terminal-types';
import type {
    CardTestAttempt, CardTestCampaign, CardTestCampaignDetail, CardTestCampaignRequest, CardTestComparison,
    CardTestComparisonRequest, CardTestHistory, CardTestVerdict, CardTestView,
} from './card-test-types';
import type { CredentialCatalog, CredentialEntry, CredentialPatch } from './credential-types';
import type { ContainerProfile, ContainerProfileEntry } from './container-profile-types';
import type {
    HarnessProfileConnectionDiagnostic, HarnessProfileModelOption, HarnessProfilesDocument, HarnessProfileSecret, HarnessProfilesState,
} from './harness-profile-types';
import type {
    AgentMCPDiagnostic, HarnessAttachment, HarnessAuthStatus, HarnessChainRun, HarnessConversation, HarnessConversationCreate,
    HarnessConversationDetail, HarnessConversationFork, HarnessConversationPatch, HarnessDeviceLoginStatus, HarnessLoginResult,
    HarnessModelConfiguration, HarnessModelPreferences, HarnessOption, HarnessOptions, HarnessRetryPreferences, HarnessUsage,
    LinkedConversationTask, RunnerIdentity, SystemScriptLog,
} from './harness-types';
import type { Toolbox, ToolboxJob, ToolboxUpdates } from './toolbox-types';
import { WorkerError, errorText } from './client-error';
import { DcmsClient } from './dcms-client';

export { WorkerError };
export type { FileTextSnapshot } from './dcms-client';

export class ContainerProfileError extends WorkerError {
    constructor(message: string, status: number, statusText: string, readonly field?: string) {
        super(message, status, statusText);
    }
}

export class WorkerClient extends DcmsClient {
    constructor(baseUrl: string, customFetch?: typeof fetch, getHeaders?: () => Promise<Record<string, string>> | Record<string, string>) {
        super(baseUrl, customFetch, getHeaders);
    }

    async credentials(options?: { local?: boolean }): Promise<CredentialCatalog> {
        const response = await this.fetch(this.getUrl('/credentials', options?.local ? { local: 'true' } : {}), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(await response.text(), response.status, response.statusText);
        return response.json();
    }

    async saveCredential(id: string, patch: CredentialPatch): Promise<CredentialEntry> {
        const { connectionName, ...values } = patch;
        return this.changeCredential(id + (connectionName?.trim() ?? ''), 'PUT', values);
    }

    async testCredential(id: string): Promise<CredentialEntry> {
        return this.changeCredential(id, 'POST');
    }

    async clearCredential(id: string): Promise<CredentialEntry> {
        return this.changeCredential(id, 'DELETE');
    }

    private async changeCredential(id: string, method: string, patch?: CredentialPatch): Promise<CredentialEntry> {
        const path = `/credentials/${encodeURIComponent(id)}${method === 'POST' ? '/test' : ''}`;
        const response = await this.fetch(this.getUrl(path), {
            method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
        });
        if (!response.ok) throw new WorkerError(await response.text(), response.status, response.statusText);
        return response.json();
    }

    // ── Harnesses ────────────────────────────────────────────────────────────────

    async diagnoseAgentMCP(id: string, commit?: string, signal?: AbortSignal): Promise<AgentMCPDiagnostic[]> {
        const url = this.getUrl(`/hybridflow-runner/agents/${encodeURIComponent(id)}/mcp-diagnostics`, commit ? { commit } : {});
        const response = await this.fetch(url, { method: 'POST', signal });
        if (!response.ok) {
            const failure = await response.json().catch(() => null);
            throw new WorkerError(failure?.error ?? `MCP diagnostics failed (${response.status})`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * Rolling rate-limit usage for the account used by the selected harness.
     * Omit the harness to read usage for the default harness.
     *
     * The service answers 404 for a harness with no account to report, and 503 when it has one and
     * could not be asked.
     */
    async getHarnessUsage(harness?: string): Promise<HarnessUsage> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/usage', harness ? { harness } : {}), { cache: 'no-store' });
        if (!response.ok) {
            const failure = await response.json().catch(() => null);
            const fallback = response.status === 404
                ? 'This harness does not provide account usage here. Check usage with the provider.'
                : 'Check the harness sign-in, then refresh again. If it still fails, check the worker logs.';
            throw new WorkerError(typeof failure?.error === 'string' ? failure.error : fallback,
                response.status, response.statusText, response.headers.get('X-Request-Id') ?? undefined);
        }
        return response.json();
    }

    /** The model and effort choices the prompt UI should offer, resolved from the installed CLI. */
    async getHarnessOptions(): Promise<HarnessOptions> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/options'), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get harness options failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    async getConfigurableHarnesses(): Promise<HarnessOption[]> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/harness-models'), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async getHarnessRetryPreferences(harness: string): Promise<HarnessRetryPreferences> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/harness-retry/${encodeURIComponent(harness)}`), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async putHarnessRetryPreferences(harness: string, prefs: HarnessRetryPreferences): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/harness-retry/${encodeURIComponent(harness)}`), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(prefs),
        });
        if (!response.ok) throw new Error(await response.text());
    }

    async getHarnessModelConfiguration(harness: string): Promise<HarnessModelConfiguration> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/harness-models/${encodeURIComponent(harness)}`), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async putHarnessModelPreferences(harness: string, prefs: HarnessModelPreferences): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/harness-models/${encodeURIComponent(harness)}`), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(prefs),
        });
        if (!response.ok) throw new Error(await response.text());
    }

    async getContainerProfiles(signal?: AbortSignal, harness?: string): Promise<string[]> {
        const url = this.getUrl('/hybridflow-runner/container-profiles', harness ? { harness } : {});
        const response = await this.fetch(url, { cache: 'no-store', signal });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async getContainerProfileEntries(signal?: AbortSignal): Promise<ContainerProfileEntry[]> {
        const url = this.getUrl('/hybridflow-runner/container-profiles', { view: 'details' });
        const response = await this.fetchContainerProfile(url, { cache: 'no-store', signal });
        const body = await response.json();
        if (!Array.isArray(body.profiles)) throw new Error('This worker does not support managing execution profiles.');
        return body.profiles;
    }

    async saveContainerProfile(profile: ContainerProfile, revision?: string): Promise<ContainerProfileEntry> {
        const path = '/hybridflow-runner/container-profiles' + (revision === undefined ? '' : `/${encodeURIComponent(profile.id)}`);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (revision !== undefined) headers['If-Match'] = `"${revision}"`;
        const response = await this.fetchContainerProfile(this.getUrl(path), {
            method: revision === undefined ? 'POST' : 'PUT', headers, body: JSON.stringify(profile),
        });
        return response.json();
    }

    async deleteContainerProfile(id: string, revision: string): Promise<void> {
        await this.fetchContainerProfile(this.getUrl(`/hybridflow-runner/container-profiles/${encodeURIComponent(id)}`), {
            method: 'DELETE', headers: { 'If-Match': `"${revision}"` },
        });
    }

    private async fetchContainerProfile(url: string, options: RequestInit): Promise<Response> {
        const response = await this.fetch(url, options);
        if (response.ok) return response;
        if (response.headers.get('Content-Type')?.startsWith('application/json')) {
            const failure = await response.json().catch(() => undefined);
            throw new ContainerProfileError(failure?.error || response.statusText, response.status, response.statusText, failure?.field);
        }
        throw new ContainerProfileError((await response.text()).trim() || response.statusText, response.status, response.statusText);
    }

    async getHarnessProfiles(): Promise<HarnessProfilesState> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/profiles'), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async putHarnessProfiles(body: HarnessProfilesDocument): Promise<HarnessProfilesState> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/profiles'), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    async putHarnessProfileSecret(id: string, value: string): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/profile-secrets/${encodeURIComponent(id)}`), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }),
        });
        if (!response.ok) throw new Error(await response.text());
    }

    async getHarnessProfileSecrets(): Promise<HarnessProfileSecret[]> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/profile-secrets'), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return (await response.json()).secrets;
    }

    async getHarnessProfileSecret(id: string): Promise<string> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/profile-secrets/${encodeURIComponent(id)}`), { cache: 'no-store' });
        if (!response.ok) throw new Error(await response.text());
        return (await response.json()).value;
    }

    async deleteHarnessProfileSecret(id: string): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/profile-secrets/${encodeURIComponent(id)}`), { method: 'DELETE' });
        if (!response.ok) throw new Error(await response.text());
    }

    async checkHarnessProfileConnection(id: string, model: string): Promise<HarnessProfileConnectionDiagnostic> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/profiles/${encodeURIComponent(id)}/connection`), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }),
        });
        if (!response.ok) {
            if (response.status === 400 && response.headers.get('Content-Type')?.includes('application/json')) return response.json();
            throw new Error(await response.text());
        }
        return response.json();
    }

    async diagnoseHarnessProfile(id: string): Promise<{ status: string; models: HarnessProfileModelOption[] }> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/profiles/${encodeURIComponent(id)}/diagnostic`), { method: 'POST' });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
    }

    /** Whether the CLI on the service host is signed in, and whether it can be signed in from here. */
    async getHarnessAuthStatus(harness?: string): Promise<HarnessAuthStatus> {
        const query = harness ? `?harness=${encodeURIComponent(harness)}` : '';
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/auth/status${query}`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get harness auth status failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Which runner this service is, and where that answer came from — the file the runners panel
     * writes, an environment export that wins over it, or none. A 404 is a service that predates
     * the endpoint, which also predates the `runner.json` document: the panel then offers no
     * "it's me" at all rather than a button whose write would land nowhere.
     */
    async getRunnerIdentity(): Promise<RunnerIdentity> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/runner'), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get runner identity failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Starts the sign-in and returns the URL for the user to open. They authorise there, copy the
     * code the page shows, and hand it back through `submitHarnessLoginCode` — the CLI stays parked
     * on its stdin in between, so the two calls belong to one flow and must not be interleaved with
     * another one. Starting again abandons an unfinished attempt.
     *
     * A 404 means the deployment does not expose signing in (see `HarnessAuthStatus.loginEnabled`).
     */
    async startHarnessLogin(): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/auth/login/start'), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Start harness login failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Hands the code copied from the authorize page to the waiting CLI. A refused code comes back
     * `ok: false` with the CLI's own message; 409 means no sign-in is in progress any more.
     */
    async submitHarnessLoginCode(code: string): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/auth/login/code'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code }),
        });
        if (!response.ok) throw new WorkerError(`Submit harness login code failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** Abandons a sign-in in progress, killing the parked CLI process. */
    async cancelHarnessLogin(): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/auth/login/cancel'), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Cancel harness login failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Stores an API key with the named harness's host CLI — the one-shot sign-in the usage panel
     * drives where the options entry advertises it. A refused key comes back `ok: false` with the
     * CLI's own message; a 404 means the deployment does not expose signing that harness in.
     */
    async submitHarnessApiKey(harness: string, key: string): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/auth/${encodeURIComponent(harness)}/key`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key }),
        });
        if (!response.ok) throw new WorkerError(`Submit harness API key failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Starts the harness's device flow and returns the page to open and the code to confirm. The CLI
     * stays parked on the approval in between, so the status below belongs to this start and must
     * not be interleaved with another one. Starting again abandons an unfinished attempt.
     *
     * A 404 means the deployment does not expose signing that harness in.
     */
    async startHarnessDeviceLogin(harness: string): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/auth/${encodeURIComponent(harness)}/login/start`), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Start harness device login failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Asks whether the approval has landed. `pending` is still waiting; reading a finished wait
     * consumes it. A 409 means no sign-in is in flight any more — cancelled, expired, or already
     * read.
     */
    async getHarnessDeviceLoginStatus(harness: string): Promise<HarnessDeviceLoginStatus> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/auth/${encodeURIComponent(harness)}/login/status`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get harness device login status failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** Abandons a device flow in progress, killing the parked CLI process. */
    async cancelHarnessDeviceLogin(harness: string): Promise<HarnessLoginResult> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/auth/${encodeURIComponent(harness)}/login/cancel`), { method: 'POST' });
        if (!response.ok) throw new WorkerError(`Cancel harness device login failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * The conversations this service holds, most recently updated first. Archived ones are left out
     * unless asked for: archiving is how a conversation leaves the switcher without being lost.
     *
     * This is the registry a client lists from — never `sessionStorage`. The `conversation` and
     * `conversation_deleted` frames of `/ws/hybridflow-runner` are what keep the result fresh without polling.
     */
    async listHarnessConversations(includeArchived?: boolean): Promise<HarnessConversation[]> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/conversations', includeArchived ? { archived: 'true' } : {}), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`List harness conversations failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** A supplied cursor waits for board changes. A null cursor means this worker has no board store. */
    async listTaskConversations(since: number | undefined, signal: AbortSignal): Promise<{
        conversationIds: string[]; boardConversationIds?: string[]; cursor: number | null;
    } | null> {
        const url = this.getUrl('/hybridflow-runner/task-conversations', since === undefined ? {} : { since: String(since) });
        const response = await this.fetch(url, { cache: 'no-store', signal });
        if (!response.ok) throw new WorkerError('Could not read task conversations', response.status, response.statusText);
        return response.status === 204 ? null : response.json();
    }

    async getConversationTasks(id: string, signal: AbortSignal): Promise<LinkedConversationTask[]> {
        const url = this.getUrl(`/hybridflow-runner/task-conversations/${encodeURIComponent(id)}`);
        const response = await this.fetch(url, { cache: 'no-store', signal });
        if (!response.ok) throw new WorkerError('Could not read the linked tasks', response.status, response.statusText);
        return response.json();
    }

    /**
     * Creates a conversation with a fixed folder relative to the DCMS root. The worker resolves
     * it to the working directory before each turn. Creation returns 404 for a missing folder
     * and 400 for one outside the DCMS root.
     */
    async createHarnessConversation(body: HarnessConversationCreate): Promise<HarnessConversation> {
        const path = body.containerProfile
            ? `/hybridflow-runner/container-profiles/${encodeURIComponent(body.containerProfile)}/conversations`
            : '/hybridflow-runner/conversations';
        const response = await this.fetch(this.getUrl(path), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!response.ok) {
            const detail = await response.json().catch(() => null);
            throw new WorkerError(detail?.error || `Create harness conversation failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * One conversation with its whole transcript. This is where history comes from: the socket
     * carries only the turn that is running, so a client renders these messages and appends the
     * live turn to them.
     */
    async getHarnessConversation(id: string): Promise<HarnessConversationDetail> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/conversations/${encodeURIComponent(id)}`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get harness conversation failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Stores one file for a harness's turn to read — a pasted screenshot, a dropped document.
     *
     * Uploads go here rather than through `/upload` because an attachment is not content: nobody
     * browsed to it and nobody named it, and a store that filled with pasted screenshots would put
     * every one of them in `git status`. It lands in the service's own state directory instead, and
     * the prompt that names its `id` is what tells a turn where to read it.
     *
     * `name` is a fallback for a blob that has none — which is every clipboard paste. What comes
     * back is the name as *stored*, reduced to path-safe characters, so a caller should render that
     * rather than the one it sent: it is what the model was told the file is called.
     */
    async uploadHarnessAttachment(file: Blob, name?: string): Promise<HarnessAttachment> {
        const formData = new FormData();
        const filename = name || (file instanceof File ? file.name : '') || 'attachment';
        formData.append('file', file, filename);
        formData.append('name', filename);
        const response = await this.fetch(this.getUrl('/hybridflow-runner/attachments'), { method: 'POST', body: formData });
        if (!response.ok) throw new WorkerError(`Upload harness attachment failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * The bytes of a stored attachment, for showing it back where it was attached.
     *
     * A Blob rather than a URL because the endpoint is behind the same bearer token as everything
     * else, and an `<img src>` carries no Authorization header — the caller turns this into an
     * object URL. A 404 is the ordinary end of an attachment's life: they are swept after a month
     * while the transcript that names them is kept.
     */
    async getHarnessAttachmentBlob(id: string): Promise<Blob> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/attachments/${encodeURIComponent(id)}`));
        if (!response.ok) throw new WorkerError(`Get harness attachment failed: ${response.statusText}`, response.status, response.statusText);
        return response.blob();
    }

    /**
     * Renames, archives, or changes the per-turn defaults of a conversation. Omitted fields
     * keep their values. To choose a different conversation folder, create a conversation.
     */
    async patchHarnessConversation(id: string, body: HarnessConversationPatch): Promise<HarnessConversation> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/conversations/${encodeURIComponent(id)}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!response.ok) throw new WorkerError(`Patch harness conversation failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Forks a conversation: a copy that carries on from a point in it — the same folder and settings,
     * the transcript down to that point, and the harness's session picked up in the same place, so it
     * remembers. The original is not touched, and the two go their own way from the fork on.
     *
     * `fromMessageId` is that point, and the copy stops *short* of it: forking is asked of a prompt,
     * and what it means is that everything before the prompt is the copy's history and the prompt
     * itself is the caller's to send again. Omitting it forks the conversation whole. A message id
     * this conversation's transcript does not hold is a `404`.
     *
     * `harness` forks *onto* another harness, which is the only way there is to change the one a
     * conversation runs on — a session id belongs to one harness, so such a copy carries the
     * transcript and starts a session of its own. Omitted keeps the source's harness.
     *
     * A turn running in the source is a `409`: the reply still being written would land in one
     * conversation and not the other, so a fork waits for it rather than interrupting it. A registry
     * that is full is a `409` too, and a folder that has gone since the source was made is a `404`.
     */
    async forkHarnessConversation(id: string, fork: HarnessConversationFork = {}): Promise<HarnessConversation> {
        const base = fork.containerProfile
            ? `/hybridflow-runner/container-profiles/${encodeURIComponent(fork.containerProfile)}` : '/hybridflow-runner';
        const response = await this.fetch(this.getUrl(`${base}/conversations/${encodeURIComponent(id)}/fork`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(fork),
        });
        if (!response.ok) {
            const detail = await response.json().catch(() => null);
            throw new WorkerError(detail?.error || `Fork harness conversation failed: ${response.statusText}`, response.status, response.statusText);
        }
        return response.json();
    }

    /**
     * Deletes a conversation, stopping any turn running in it first. Only this service's record
     * goes — the CLI's own session file on the host is not ours to purge. The 204 carries no body.
     */
    async deleteHarnessConversation(id: string): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/conversations/${encodeURIComponent(id)}`), { method: 'DELETE' });
        if (!response.ok) throw new WorkerError(`Delete harness conversation failed: ${response.statusText}`, response.status, response.statusText);
    }

    // ── The board's runs ────────────────────────────────────────────────
    //
    // A run belongs to worker, not to a page: it plays a flow node, files what the harness said under
    // it, marks it and follows the chain whether or not a browser is connected. The calls below
    // are how a client asks about them and acts on them; how it *learns* about them is the
    // `chainRun` frame, broadcast to every open socket, since they are service-wide and every tab has to agree.
    //
    // Each run is named by its ID. Two boards
    // play side by side, as do two chains of one board started from different flow nodes. A run stays in the
    // list once it has ended, saying so, which is what a restart is offered on.

    /** Every run the service knows, live and lately ended. Read once at start-up; the socket carries
     *  every change after it. */
    async getChainRuns(): Promise<HarnessChainRun[]> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/chain-runs'), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Get chain runs failed'), response.status, response.statusText);
        return (await response.json()).runs ?? [];
    }

    async createRootTerminal(): Promise<ScriptTerminal> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/terminals'), { method: 'POST' });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Create terminal failed'), response.status, response.statusText);
        return response.json();
    }

    async createProfileTerminal(id: string, revision: string, folder: string): Promise<ScriptTerminal> {
        const path = `/hybridflow-runner/container-profiles/${encodeURIComponent(id)}/terminals`;
        const response = await this.fetchContainerProfile(this.getUrl(path), {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': `"${revision}"` },
            body: JSON.stringify({ folder }),
        });
        return response.json();
    }

    async listScriptTerminals(signal?: AbortSignal): Promise<ScriptTerminal[]> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/terminals'), { cache: 'no-store', signal });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Read terminals failed'), response.status, response.statusText);
        return response.json();
    }

    async editScriptTerminal(id: string, patch: Pick<Partial<ScriptTerminal>, 'title' | 'archived'>): Promise<ScriptTerminal> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/terminals/${encodeURIComponent(id)}`), {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Update terminal failed'), response.status, response.statusText);
        return response.json();
    }

    async deleteScriptTerminal(id: string): Promise<void> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/terminals/${encodeURIComponent(id)}`), { method: 'DELETE' });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Delete terminal failed'), response.status, response.statusText);
    }

    async getSystemScriptLogs(runId: string, signal?: AbortSignal): Promise<SystemScriptLog[]> {
        const response = await this.fetch(this.getUrl(`/hybridflow-runner/chain-runs/${encodeURIComponent(runId)}/script-logs`), { cache: 'no-store', signal });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Read script logs failed'), response.status, response.statusText);
        return (await response.json()).scripts ?? [];
    }

    getCardTest(handle: string, id: string, test: string, signal?: AbortSignal): Promise<CardTestView> {
        return this.cardTestRequest('GET', handle, id, `/tests/${encodeURIComponent(test)}`, undefined, signal);
    }

    runCardTest(handle: string, id: string, test: string, containerProfile: string): Promise<CardTestAttempt> {
        return this.cardTestRequest('POST', handle, id, `/tests/${encodeURIComponent(test)}/run`, { containerProfile });
    }

    reviewCardTest(handle: string, id: string, test: string, attemptId: string, verdict: CardTestVerdict, note: string): Promise<CardTestAttempt> {
        return this.cardTestRequest('PATCH', handle, id, `/tests/${encodeURIComponent(test)}/verdict`, { attemptId, verdict, note });
    }

    startCardTestCampaign(handle: string, id: string, request: CardTestCampaignRequest): Promise<CardTestCampaign> {
        return this.cardTestRequest('POST', handle, id, '/test-campaigns', request);
    }

    getCardTestHistory(handle: string, id: string, before?: number, signal?: AbortSignal): Promise<CardTestHistory> {
        const query = before === undefined ? '' : `?before=${before}`;
        return this.cardTestRequest('GET', handle, id, '/test-campaigns' + query, undefined, signal);
    }

    getCardTestCampaign(handle: string, id: string, campaign: string, signal?: AbortSignal): Promise<CardTestCampaignDetail> {
        return this.cardTestRequest('GET', handle, id, `/test-campaigns/${encodeURIComponent(campaign)}`, undefined, signal);
    }

    getCardTestAttempt(handle: string, id: string, attempt: string, signal?: AbortSignal): Promise<CardTestAttempt> {
        return this.cardTestRequest('GET', handle, id, `/test-attempts/${encodeURIComponent(attempt)}`, undefined, signal);
    }

    compareCardTests(handle: string, id: string, request: CardTestComparisonRequest, signal?: AbortSignal): Promise<CardTestComparison> {
        return this.cardTestRequest('POST', handle, id, '/test-comparison', request, signal);
    }

    private async cardTestRequest<T>(
        method: string, handle: string, id: string, suffix: string, body?: object, signal?: AbortSignal,
    ): Promise<T> {
        const path = `/hybridflow-runner/boards/${encodeURIComponent(handle)}/flow-nodes/${encodeURIComponent(id)}${suffix}`;
        const response = await this.fetch(this.getUrl(path), {
            method, cache: 'no-store', signal,
            headers: body ? { 'Content-Type': 'application/json' } : undefined, body: JSON.stringify(body),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Card test request failed'), response.status, response.statusText);
        return response.json();
    }

    /**
     * Plays a flow node of a board, and then whatever that flow node names after it, under `name` — what the
     * person starting it called this run. Other runs are left alone.
     *
     * Refused (400) for a flow node whose settings do not name a model, an effort, a permission mode and a
     * folder: nothing writes any of them for it, so nothing plays it. Refused (409) for a flow node
     * another run is already playing. Pass the completed predecessor ID to queue an exclusive gateway arrival.
     */
    async playChainRun(path: string, flowNodeId: string, name: string, afterPredecessor?: boolean, predecessorId?: string, containerProfile?: string): Promise<HarnessChainRun | null> {
        // An older worker cannot treat the profiled action as an ordinary host Play.
        const action = containerProfile
            ? `/hybridflow-runner/container-profiles/${encodeURIComponent(containerProfile)}/play`
            : '/hybridflow-runner/chain-runs/play';
        const response = await this.fetch(this.getUrl(action), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, flowNodeId, name, afterPredecessor, predecessorId }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Play chain run failed'), response.status, response.statusText);
        return (await response.json()).run ?? null;
    }

    /**
     * Ends one run. The turn under way is left to finish and is filed like any other — it is the
     * user's to interrupt, from the chat — and nothing after it is started. A system script is
     * cancelled immediately. A run waiting to try a
     * flow node again ends at once, and a suspended one ends where it stands. The run stays in the list
     * either way, saying it is over.
     */
    async stopChainRun(runId: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/chain-runs/stop'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Stop chain run failed'), response.status, response.statusText);
    }

    /**
     * Resumes a suspended run in its conversation. Set startTurn to continue immediately.
     * By default the runner waits for a separate prompt before starting a continuation turn itself.
     */
    async resumeChainRun(runId: string, startTurn?: boolean): Promise<HarnessChainRun | null> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/chain-runs/resume'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId, startTurn }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Resume chain run failed'), response.status, response.statusText);
        return (await response.json()).run ?? null;
    }

    /**
     * Plays an ended run again from its starting flow node, keeping its name and its place in the
     * list. An interrupted AI task continues in its conversation.
     */
    async restartChainRun(runId: string): Promise<HarnessChainRun | null> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/chain-runs/restart'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Restart chain run failed'), response.status, response.statusText);
        return (await response.json()).run ?? null;
    }

    /** Takes an ended run out of the list. Refused (409) while it is still playing. */
    async forgetChainRun(runId: string): Promise<void> {
        const response = await this.fetch(this.getUrl('/hybridflow-runner/chain-runs/forget'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId }),
        });
        if (!response.ok) throw new WorkerError(await errorText(response, 'Forget chain run failed'), response.status, response.statusText);
    }

    // ── Toolbox ───────────────────────────────────────────────────────────────
    //
    // Toolbox: what the service can put on the machine it runs on, and which MCP
    // servers a turn is handed. Every call names catalogue ids — the catalogue is compiled
    // into the service binary, so an id it does not declare is a 400 and there is no way to ask for
    // anything else.

    /** The whole panel: the catalogue, the state of each row, and the install in flight if any. */
    async getToolbox(signal?: AbortSignal): Promise<Toolbox> {
        const response = await this.fetch(this.getUrl('/toolbox'), { cache: 'no-store', signal });
        if (!response.ok) throw new WorkerError(`Get toolbox failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** Check for newer component versions without fetching the inventory again. */
    async getToolboxUpdates(): Promise<ToolboxUpdates> {
        const response = await this.fetch(this.getUrl('/toolbox/updates'), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError('Could not check for component updates.', response.status, response.statusText);
        return response.json();
    }

    /** Start an update job for the selected component. The worker verifies the version before installing. */
    async updateToolboxComponent(id: string): Promise<ToolboxJob> {
        const response = await this.fetch(this.getUrl(`/toolbox/update/${encodeURIComponent(id)}`), { method: 'POST' });
        if (!response.ok) throw new WorkerError(await response.text() || 'Could not start the update.', response.status, response.statusText);
        return response.json();
    }

    /**
     * Starts installing `ids` and everything they require, and answers the job as soon as it is
     * running — the work takes minutes, so poll `getToolboxJob` while `state` is `running`.
     *
     * The service resolves the dependency closure itself; passing the closure is not required, and
     * a component already installed is skipped unless it is named explicitly (which is how a row
     * reported `missing` is repaired). A second call while a job runs is a 400: installs are serial.
     */
    async installToolboxComponents(ids: string[]): Promise<ToolboxJob> {
        const response = await this.fetch(this.getUrl('/toolbox/install'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids }),
        });
        if (!response.ok) throw new WorkerError(`Install failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Removes what this service installed, and only that: something already on the machine when the
     * panel first ran, or still required by another installed component, is a 400 with the reason.
     */
    async uninstallToolboxComponents(ids: string[]): Promise<ToolboxJob> {
        const response = await this.fetch(this.getUrl('/toolbox/uninstall'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids }),
        });
        if (!response.ok) throw new WorkerError(`Uninstall failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /**
     * Switches MCP servers on or off for turns without touching what is on disk. Nothing is
     * installed or removed, so the answer is the new state of the whole panel rather than a job.
     */
    async setToolboxRegistration(ids: string[], enabled: boolean): Promise<Toolbox> {
        const response = await this.fetch(this.getUrl('/toolbox/registration'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids, enabled }),
        });
        if (!response.ok) throw new WorkerError(`Set registration failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }

    /** One job's state and the output so far. Only the job in hand is kept; an older id is a 400. */
    async getToolboxJob(id: string): Promise<ToolboxJob> {
        const response = await this.fetch(this.getUrl(`/toolbox/jobs/${encodeURIComponent(id)}`), { cache: 'no-store' });
        if (!response.ok) throw new WorkerError(`Get job failed: ${response.statusText}`, response.status, response.statusText);
        return response.json();
    }
}
