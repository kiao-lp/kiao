import { WorkerError, type WorkerClient } from 'kiao-worker';

export const TASK_DESCRIPTION_FOOTER_PATH = 'kiao-user-config/task-description-footer.md';

export async function loadTaskDescriptionFooter(client: Pick<WorkerClient, 'getFileText'>): Promise<string> {
    try {
        return await client.getFileText(TASK_DESCRIPTION_FOOTER_PATH, { cache: 'no-store' });
    } catch (cause) {
        if (cause instanceof WorkerError && cause.response.status === 404) return '';
        throw cause;
    }
}
