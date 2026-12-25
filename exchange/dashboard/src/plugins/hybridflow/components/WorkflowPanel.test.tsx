import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from 'src/test/render';
import { CentralStackProvider, ToolBarHostContext, useCentralStackControls } from 'src/core/dashboard-ui/documents/CentralStack-ctx';
import { WorkflowPanel } from './WorkflowPanel';
import { Workflow } from '../boardContent';
import { WORKFLOW_TAB_ID } from '../constants';

const board = vi.hoisted(() => ({
    selectedWorkflowGroup: null as Workflow | null,
    editWorkflow: vi.fn(),
    removeWorkflows: vi.fn(),
    titleCaret: null as string | null,
    takeTitleCaret: vi.fn(),
}));

vi.mock('../Hybridflow-ctx', () => ({
    useHybridflow: () => board,
}));

vi.mock('@kiao-dashboard-kit/code-editor', () => ({
    CodeMirrorJsonEditor: ({ value }: { value: string }) => <textarea aria-label="Workflow values (JSON)" value={value} readOnly />,
}));

const workflowOf = (name: string): Workflow => ({ id: 'w1', name });

function WorkflowTab() {
    const { controls } = useCentralStackControls(WORKFLOW_TAB_ID);
    return <>
        <div role="toolbar" aria-label="Workflow tab bar">{controls}</div>
        <ToolBarHostContext.Provider value={WORKFLOW_TAB_ID}><WorkflowPanel /></ToolBarHostContext.Provider>
    </>;
}

const show = (workflow: Workflow | null) => {
    board.selectedWorkflowGroup = workflow;
    return render(<CentralStackProvider><WorkflowTab /></CentralStackProvider>);
};

beforeEach(() => {
    vi.clearAllMocks();
    board.selectedWorkflowGroup = null;
    board.titleCaret = null;
});

afterEach(() => {
    cleanup();
});

describe('naming a workflow', () => {
    it('renames the open workflow as the name is typed', () => {
        show(workflowOf('Sprint'));

        fireEvent.change(screen.getByTestId('workflow-name'), { target: { value: 'Release' } });

        expect(board.editWorkflow).toHaveBeenCalledWith('w1', 'Release');
    });

    it('shows the workflow values', () => {
        show(workflowOf('Sprint'));
        const panel = within(screen.getByTestId('workflow-panel'));
        expect(panel.getByRole('textbox', { name: 'Workflow values (JSON)' })).toHaveValue('{}');
    });

    it('takes the focus into the name where the rectangle asked for it', () => {
        board.titleCaret = 'w1';
        show(workflowOf(''));

        expect(screen.getByTestId('workflow-name')).toHaveFocus();
        expect(board.takeTitleCaret).toHaveBeenCalled();
    });

    it('asks for a rectangle where none is open', () => {
        show(null);
        expect(screen.getByText('Select a workflow on the board to edit it.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Delete workflow' })).toBeNull();
    });
});

describe('deleting a workflow', () => {
    it('asks before taking the open workflow off', async () => {
        show(workflowOf('Sprint'));

        const strip = within(screen.getByRole('toolbar', { name: 'Workflow tab bar' }));
        fireEvent.click(strip.getByRole('button', { name: 'Delete workflow' }));

        await waitFor(() => expect(document.body.textContent).toContain('Delete the workflow “Sprint”?'));
        expect(board.removeWorkflows).not.toHaveBeenCalled();
    });

    it('takes the open workflow off once confirmed', async () => {
        show(workflowOf('Shapes'));

        fireEvent.click(screen.getByTestId('delete-workflow'));
        const dialog = await screen.findByRole('dialog', { name: 'Delete the workflow “Shapes”?' });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Delete workflow' }));

        await waitFor(() => expect(board.removeWorkflows).toHaveBeenCalledWith(['w1']));
    });
});
