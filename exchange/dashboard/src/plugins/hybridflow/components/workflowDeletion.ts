import type { BoardGroup } from '../service/types';
import type { FlowNode, Workflow } from '../boardContent';
import { renderNodeContext, roleValues } from '../nodeContext';

export const workflowDeletion = (workflow: Workflow, nodes: FlowNode[], board?: BoardGroup | null) => {
    const name = renderNodeContext(workflow.name, { board, workflow, roles: roleValues(nodes) });
    return {
        title: `Delete the workflow “${name || 'Untitled'}”?`,
        description: 'The flow nodes stay on the board as ungrouped elements.',
        confirmText: 'Delete workflow',
    };
};
