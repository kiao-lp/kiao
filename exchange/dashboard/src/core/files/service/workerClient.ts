import { WorkerClient, type FileDto } from 'kiao-worker';

// The endpoint a file action runs through.
const ACTION_RUN_PATH = "/actions/run";

export type FileSource = Pick<WorkerClient, 'listFiles' | 'getFileSnapshot' |
  'getFileTextSnapshot' | 'getFileBlob' | 'getDownloadUrl' | 'updateFileIfMatch'> & {
  getFileMetadata(path: string): Promise<FileDto | null>;
};

const clientAt = (
  base: string,
  getToken?: () => string | undefined,
  freshenToken?: () => Promise<void>,
): WorkerClient => {
  const baseUrl = new URL(base, window.location.origin).toString().replace(/\/$/, "");
  if (!getToken) {
    return new WorkerClient(baseUrl);
  }
  const authHeaders = (): Record<string, string> => {
    const token = getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
  return new WorkerClient(
    baseUrl,
    async (url, init) => {
      if (freshenToken && String(url).includes(ACTION_RUN_PATH)) await freshenToken();
      return fetch(url, { ...init, headers: { ...init?.headers, ...authHeaders() } });
    },
    authHeaders,
  );
};

export const createWorkerClient = (getToken?: () => string | undefined, freshenToken?: () => Promise<void>) =>
  clientAt('/api/files', getToken, freshenToken);

export const createFileClient = (base: string, getToken?: () => string | undefined): FileSource =>
  clientAt(base, getToken);
