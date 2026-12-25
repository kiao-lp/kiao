import type { HarnessPermissionMode } from 'kiao-worker';
import type { AIDefaults } from '../flowNodeSettings';

/** A direct link is distinct from the legacy request to create a new task on a board. */
export const boardConversationLink = (id: string, defaults?: AIDefaults) => ({
    linkToBoard: id,
    permissionMode: defaults?.permission as HarnessPermissionMode | undefined,
});
