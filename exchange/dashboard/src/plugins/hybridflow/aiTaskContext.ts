import type { FlowNode } from './boardContent';
import { firstUnresolvedContextReference, type NodeContext } from './nodeContext';

const workflowAssignment = /^currentWor?kflow\./;
const fenceLine = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;

function readAssignmentValue(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

// Match the runner's WorkflowAssignments, including longer fences around ordinary examples.
function readTaskAssignments(body: string) {
    if (!body.includes('currentWorkflow.') && !body.includes('currentWokflow.')) return { body };
    const lines = body.replaceAll('\r\n', '\n').split('\n');
    const kept: string[] = [];
    const entries: [string, unknown][] = [];
    let from = 0;
    let opening: { fence: string; label: string; index: number } | undefined;
    for (const [index, line] of lines.entries()) {
        const match = fenceLine.exec(line);
        if (!match) continue;
        const [, fence, info] = match;
        const label = info.trim();
        if (!opening) {
            opening = { fence, label, index };
            continue;
        }
        if (fence[0] !== opening.fence[0] || fence.length < opening.fence.length || label) continue;
        if (workflowAssignment.test(opening.label)) {
            const field = opening.label.replace(workflowAssignment, '');
            if (!/^[^\s\p{Z}.{}`]+$/u.test(field)) return { error: `needs a valid field name in ${opening.label}.` };
            if (field === 'name' || field === 'id') return { error: `sets ${field}, which is read-only.` };
            entries.push([field, readAssignmentValue(lines.slice(opening.index + 1, index).join('\n'))]);
            kept.push(...lines.slice(from, opening.index));
            from = index + 1;
        }
        opening = undefined;
    }
    if (opening && workflowAssignment.test(opening.label)) return { error: `needs a closing fence for ${opening.label}.` };
    if (!entries.length) return { body };
    return { body: kept.concat(lines.slice(from)).join('\n'), values: Object.fromEntries(entries) };
}

export function aiTaskContextIssue(node: FlowNode, context: NodeContext): { label: string; description: string } | undefined {
    const assignments = readTaskAssignments(node.body);
    if (assignments.error !== undefined) return { label: 'Description', description: assignments.error };
    if (assignments.values) {
        const workflow = context.workflow;
        if (!workflow) return { label: 'Description', description: 'sets workflow values. Add this task to a workflow.' };
        context = { ...context, workflow: { ...workflow, values: { ...workflow.values, ...assignments.values } } };
    }
    const fields = {
        ...(assignments.body.trim() ? { Description: assignments.body } : { Title: node.title }),
        'Success criteria': node.criteria.map(criterion => criterion.text.trim()).join('\n- '),
        'Task folder': node.settings.folder ?? '',
    };
    for (const [label, text] of Object.entries(fields)) {
        const reference = firstUnresolvedContextReference(text, context);
        if (reference) return { label, description: `cannot resolve ${reference}. Define the value or correct the reference.` };
    }
}
