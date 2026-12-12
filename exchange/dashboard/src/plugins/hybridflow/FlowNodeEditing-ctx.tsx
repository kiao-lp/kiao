import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkerClient } from '@kiao-dashboard-core';
import { equalGroupValues } from './groupValues';
import { isSchemaValue, isUiSchema } from './valueType';
import { FlowNodeEdit } from './boardOps';
import { useHybridflow } from './Hybridflow-ctx';
import { RUNNER_KEY, SettingsChanges, withSettings } from './flowNodeSettings';
import { readSchedule } from './flowNodeSchedule';
import { FlowNodeStatus, taskInputsReadOnly } from './flowNodeStatus';
import { FlowNodeSuccess } from './flowNodeSuccess';
import { ensureDefaultFlowNodeTemplates, templateForType } from './flowNodeTemplates';
import { SuccessCriterion, TaskComplexity } from './boardContent';

interface FlowNodeEditingValue {
    readOnly: boolean;
    /** Draft texts; local echoes must not re-seed CodeMirror and reset its caret. */
    title: string;
    body: string;
    note: string;
    valueText: string;
    valueError: string;
    uiSchemaText: string;
    uiSchemaError?: string;
    editUiSchemaText: (next: string) => void;
    editTitle: (next: string) => void;
    editBody: (next: string) => void;
    editNote: (next: string) => void;
    editValueText: (next: string) => void;
    editValueType: (next: string) => void;
    editOutputType: (next: string) => void;
    editTags: (next: string[]) => void;
    editCriteria: (next: SuccessCriterion[]) => void;
    editComplexity: (next: TaskComplexity) => void;
    editMeta: (changes: SettingsChanges) => void;
    editSchedule: (next: string, duration?: string) => void;
    editSuccess: (next: FlowNodeSuccess) => void;
    editStatus: (next: FlowNodeStatus) => void;

    templates: string[];
    templatePath: string | null;
    pickTemplate: (path: string | null) => void;
}

const FlowNodeEditingContext = createContext<FlowNodeEditingValue | null>(null);

export const useFlowNodeEditing = (): FlowNodeEditingValue => {
    const context = useContext(FlowNodeEditingContext);
    if (!context) throw new Error('useFlowNodeEditing must be used within a FlowNodeEditingProvider');
    return context;
};

function useNodeText(value: string, openingId: number, nodeId: string | null) {
    const [draft, setDraft] = useState(value);
    useLayoutEffect(() => setDraft(value), [value, openingId, nodeId]);
    return [draft, setDraft] as const;
}

/** One draft for the node panel; it outlives a hidden toolbar's unmounted tab. */
export const FlowNodeEditingProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
    const { board, handle, selectedFlowNode, openingId, editFlowNode, editFlowNodeBody, setFlowNodeStatus } = useHybridflow();
    const client = useWorkerClient();

    const [valueText, setValueText] = useState('{}');
    const [valueError, setValueError] = useState('');
    const [uiDraft, setUiDraft] = useState<{ text: string; saved?: Record<string, unknown>; error?: string }>();
    const [templates, setTemplates] = useState<string[]>([]);
    const [templatePath, setTemplatePath] = useState<string | null>(null);

    const flowNode = selectedFlowNode?.flowNode ?? null;
    const flowNodeId = flowNode?.id ?? null;
    const [title, setTitle] = useNodeText(flowNode?.title ?? '', openingId, flowNodeId);
    const [body, setBody] = useNodeText(flowNode?.body ?? '', openingId, flowNodeId);
    const [note, setNote] = useNodeText(flowNode?.note ?? '', openingId, flowNodeId);
    const boardId = board?.id;
    const readOnly = !!flowNode && taskInputsReadOnly(flowNode.type, flowNode.status);

    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const bodyTarget = useRef({ boardId, flowNodeId });
    bodyTarget.current = { boardId, flowNodeId };

    /** Ensure templates only when a board opens; this provider also lives on non-board pages. */
    const workerClient = useRef(client);
    workerClient.current = client;
    useEffect(() => {
        if (!handle) return;
        let cancelled = false;
        ensureDefaultFlowNodeTemplates(workerClient.current)
            .catch((): string[] => [])
            .then(found => { if (!cancelled) setTemplates(found); });
        return () => { cancelled = true; };
    }, [handle]);

    const writtenValue = useRef<unknown>({});
    useEffect(() => {
        writtenValue.current = flowNode ? flowNode.value : {};
        setValueText(JSON.stringify(writtenValue.current, null, 2));
        setValueError('');
        setTemplatePath(flowNode ? templateForType(flowNode.type) : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openingId, flowNodeId]);

    const schemaCardId = flowNode && isSchemaValue(flowNode) ? flowNode.id : undefined;
    useEffect(() => setUiDraft(undefined), [openingId, schemaCardId]);

    // Apply external changes without re-seeding, preserving the caret and preventing stale writes.
    useEffect(() => {
        if (!flowNode) return;
        if (!equalGroupValues(flowNode.value, writtenValue.current)) {
            writtenValue.current = flowNode.value;
            setValueText(JSON.stringify(flowNode.value, null, 2));
            setValueError('');
        }
    }, [flowNode]);

    const editTitle = useCallback((next: string) => {
        if (!flowNodeId) return;
        setTitle(next);
        editFlowNode(flowNodeId, { title: next });
    }, [flowNodeId, editFlowNode]);

    const editBody = useCallback((next: string) => {
        if (!flowNodeId || readOnlyRef.current) return;
        // An image may finish uploading after the selected task has changed.
        if (bodyTarget.current.boardId !== boardId || bodyTarget.current.flowNodeId !== flowNodeId) return;
        setBody(next);
        editFlowNodeBody(flowNodeId, next);
    }, [boardId, flowNodeId, editFlowNodeBody]);

    const editNote = useCallback((next: string) => {
        if (!flowNodeId) return;
        setNote(next);
        editFlowNode(flowNodeId, { note: next });
    }, [flowNodeId, editFlowNode]);

    const storedUi = flowNode?.uiSchema;
    const currentUiDraft = uiDraft && equalGroupValues(uiDraft.saved, storedUi) ? uiDraft : undefined;
    const uiSchemaText = currentUiDraft?.text ?? JSON.stringify(storedUi, null, 2) ?? '';
    const uiSchemaError = currentUiDraft?.error;
    const editUiSchemaText = useCallback((text: string) => {
        if (!flowNode || !isSchemaValue(flowNode)) return;
        let parsed: Record<string, unknown> | null = null;
        if (text.trim()) {
            try {
                const input: unknown = JSON.parse(text);
                if (!isUiSchema(input)) {
                    setUiDraft({ text, saved: storedUi, error: 'The UI schema must be a JSON object.' });
                    return;
                }
                parsed = input;
            } catch {
                setUiDraft({ text, saved: storedUi, error: 'Invalid JSON' });
                return;
            }
        }
        setUiDraft({ text, saved: parsed ?? undefined });
        if (!equalGroupValues(parsed ?? undefined, storedUi)) editFlowNode(flowNode.id, { uiSchema: parsed });
    }, [flowNode, storedUi, editFlowNode]);

    const editValueType = useCallback((next: string) => {
        if (flowNodeId) editFlowNode(flowNodeId, { valueType: next });
    }, [flowNodeId, editFlowNode]);

    const editOutputType = useCallback((next: string) => {
        if (flowNodeId && !readOnlyRef.current) editFlowNode(flowNodeId, { outputType: next });
    }, [flowNodeId, editFlowNode]);

    const editValueText = useCallback((next: string) => {
        if (!flowNodeId) return;
        setValueText(next);
        try {
            const parsed: unknown = JSON.parse(next);
            writtenValue.current = parsed;
            setValueError('');
            editFlowNode(flowNodeId, { value: parsed });
        } catch {
            setValueError('Invalid JSON');
        }
    }, [flowNodeId, editFlowNode]);

    // Settings edits must not implicitly replace the body; template insertion is explicit.
    const writeMeta = useCallback((changes: SettingsChanges, also?: FlowNodeEdit) => {
        if (!flowNode) return;
        editFlowNode(flowNode.id, { settings: withSettings(flowNode.settings, changes), ...also });
    }, [flowNode, editFlowNode]);

    const editMeta = useCallback((changes: SettingsChanges) => {
        if (readOnlyRef.current && Object.keys(changes).some(key => key !== RUNNER_KEY)) return;
        writeMeta(changes);
    }, [writeMeta]);

    const editSchedule = useCallback((next: string, duration = '') => {
        if (flowNodeId) editFlowNode(flowNodeId, { at: readSchedule(next), duration });
    }, [flowNodeId, editFlowNode]);

    const editTags = useCallback((next: string[]) => {
        if (flowNodeId) editFlowNode(flowNodeId, { tags: next });
    }, [flowNodeId, editFlowNode]);

    const editCriteria = useCallback((next: SuccessCriterion[]) => {
        if (flowNodeId && !readOnlyRef.current) editFlowNode(flowNodeId, { criteria: next });
    }, [flowNodeId, editFlowNode]);

    const editComplexity = useCallback((next: TaskComplexity) => {
        if (flowNodeId) editFlowNode(flowNodeId, { complexity: next });
    }, [flowNodeId, editFlowNode]);

    const editSuccess = useCallback((next: FlowNodeSuccess) => {
        if (flowNodeId && !readOnlyRef.current) editFlowNode(flowNodeId, { onSuccess: next });
    }, [flowNodeId, editFlowNode]);

    const editStatus = useCallback((next: FlowNodeStatus) => {
        if (flowNodeId) setFlowNodeStatus(flowNodeId, next);
    }, [flowNodeId, setFlowNodeStatus]);

    const value = useMemo(() => ({
        readOnly, title, body, note, valueText, valueError, uiSchemaText, uiSchemaError, editUiSchemaText, editTitle, editBody, editNote, editValueText, editValueType, editOutputType,
        editTags, editCriteria, editComplexity,
        editMeta, editSchedule,
        editSuccess, editStatus, templates, templatePath, pickTemplate: setTemplatePath,
    }), [readOnly, title, body, note, valueText, valueError, uiSchemaText, uiSchemaError, editUiSchemaText, editTitle, editBody, editNote, editValueText, editValueType, editOutputType,
        editTags, editCriteria, editComplexity,
        editMeta, editSchedule,
        editSuccess, editStatus, templates, templatePath]);

    return <FlowNodeEditingContext.Provider value={value}>{children}</FlowNodeEditingContext.Provider>;
};
