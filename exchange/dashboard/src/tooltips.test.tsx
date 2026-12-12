import { describe, it, expect } from 'vitest';
import {
    AGENT_HELP, EFFORT_HELP, FOLDER_HELP, RUNNER_HELP, SCHEDULE_HELP,
    STATUS_HELP, UNLINK_HELP, NEXT_HELP, PARALLEL_GATEWAY_BRANCHES_HELP, TRANSITION_HELP,
    COMPACT_HELP, TRANSITION_BROKEN, COMPLEXITY_HELP, VALUE_TYPE_HELP,
} from './plugins/hybridflow/components/FlowNodeControls';
import { HARNESS_HELP } from './plugins/hybridflow/agentic-resources/useAgentHarnessOptions';
import { INSTRUCTIONS_HELP } from './plugins/hybridflow/agentic-resources/components/AgentPackageFields';
import { DELETE_HELP } from './plugins/hybridflow/agentic-resources/components/AgenticResourcesPanel';
import {
    SEEN_HELP, DELETE_HELP as RUNNER_DELETE_HELP, ITS_ME_HELP, ENV_PINNED_HELP,
} from './plugins/hybridflow/components/RunnersPanel';
import {
    CHAIN_HELP, BRANCH_CHAIN_HELP, BROKEN_NOTE, INVALID_HELP, MARK_HELP,
} from './plugins/hybridflow/components/FlowNodeCard';
import { TAGS_HELP } from './plugins/tags/TagPicker';
import { RENAME_HELP } from './plugins/tags/TagsPanel';
import { HELP as FLOW_NODE_TEMPLATE_HELP } from './plugins/hybridflow/components/FlowNodeTemplateMenu';
import { DEFAULT_PERMISSION_MODE_HELP, PERMISSION_MODE_HELP } from './plugins/hybridflow/flowNodeSettings';
import { SYNTAX_HELP as FILE_SEARCH_SYNTAX_HELP } from './core/files/browser/FileSearchInput';
import { SYNTAX_HELP as TEMPLATE_SYNTAX_HELP } from './kit/template-fields/TemplateCollectionEditor';
import { KIND_META } from './core/toolbox/itemKinds';

const STRINGS = {
    AGENT_HELP, EFFORT_HELP, DEFAULT_PERMISSION_MODE_HELP, FOLDER_HELP, RUNNER_HELP, SCHEDULE_HELP,
    STATUS_HELP, UNLINK_HELP, NEXT_HELP, PARALLEL_GATEWAY_BRANCHES_HELP, TRANSITION_HELP,
    COMPACT_HELP, TRANSITION_BROKEN, COMPLEXITY_HELP, VALUE_TYPE_HELP,
    HARNESS_HELP, INSTRUCTIONS_HELP, DELETE_HELP,
    SEEN_HELP, RUNNER_DELETE_HELP, ITS_ME_HELP, ENV_PINNED_HELP,
    CHAIN_HELP, BRANCH_CHAIN_HELP, BROKEN_NOTE, INVALID_HELP,
    TAGS_HELP, RENAME_HELP, FLOW_NODE_TEMPLATE_HELP,
    FILE_SEARCH_SYNTAX_HELP, TEMPLATE_SYNTAX_HELP,
    ...Object.fromEntries(PERMISSION_MODE_HELP),
    ...MARK_HELP,
    ...Object.fromEntries(Object.entries(KIND_META).map(([kind, meta]) => [kind, meta.hint])),
};

describe('tooltip explanations use fewer than 32 words', () => {
    for (const [name, text] of Object.entries(STRINGS)) {
        it(name, () => {
            const count = text.split(/\s+/).filter(Boolean).length;
            expect(count, `${name}: ${text}`).toBeGreaterThanOrEqual(1);
            expect(count, `${name} is ${count} words: ${text}`).toBeLessThan(32);
        });
    }
});

describe('toolbox tooltip names use fewer than eight words', () => {
    for (const [kind, { label }] of Object.entries(KIND_META)) {
        it(kind, () => {
            const words = label.trim().split(/\s+/).filter(Boolean);
            expect(words.length).toBeGreaterThan(0);
            expect(words.length).toBeLessThan(8);
        });
    }
});
