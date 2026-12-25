import { FileZipOutlined } from '@ant-design/icons';
import { WorkerError, type WorkerClient } from 'kiao-worker';
import { dcmsLinkOf } from 'kiao-worker/utils';
import { message } from '../../ui-foundation/feedback/message';

export const createZipItem = {
    label: 'Create ZIP',
    icon: <FileZipOutlined aria-hidden />,
};

// Both the context menu and the row's actions can start the same operation.
const pending = new Set<string>();

export async function createZip(client: WorkerClient, folder: string, refresh: () => void) {
    if (!folder || pending.has(folder)) return;
    pending.add(folder);
    const source = dcmsLinkOf(folder);
    const key = `create-zip:${folder}`;
    message.loading({ key, content: `Creating ZIP of ${source}…`, duration: 0 });
    try {
        const archive = await client.createZip(folder);
        refresh();
        message.success({ key, content: `Created ${dcmsLinkOf(archive.path)}`, duration: 3 });
    } catch (error) {
        console.error('Could not create ZIP', folder, error);
        const status = error instanceof WorkerError && error.response.status;
        const content = status === 404
            ? `Could not find ${source}. Refresh the file list and try again.`
            : status === 409
                ? `No ZIP name is available for ${source}. Rename an existing archive and try again.`
                : `Could not create a ZIP of ${source}. Check that the folder is accessible and try again.`;
        message.error({ key, content });
    } finally {
        pending.delete(folder);
    }
}
