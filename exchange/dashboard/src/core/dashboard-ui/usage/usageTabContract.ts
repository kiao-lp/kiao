import type { ComponentType } from 'react';
import type { ManualTopic } from '../../user-manual/manualNavigation';

// Keep the saved tab placement and conversation sign-in links valid.
export const USAGE_TAB_ID = 'chat-usage';
export const HARNESS_USAGE_CAPABILITY = 'usage.harnesses';

export interface HarnessUsageContribution {
    Sections: ComponentType;
    documentation: readonly ManualTopic[];
}
