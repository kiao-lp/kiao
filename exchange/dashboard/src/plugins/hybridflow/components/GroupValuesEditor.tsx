import React, { useRef, useState } from 'react';
import { Tooltip } from '@kiao-dashboard-core';
import type { JsonSchema } from '@kiao-dashboard-kit/code-editor';
import type { ContextGroup } from '../service/types';
import { useDraftWriter } from '../useDraftWriter';
import { diffGroupValues, equalGroupValues, parseGroupValues, type GroupValues, type GroupValuesPatch } from '../groupValues';
import { SchemaValueSelect, useSchemaValues } from './SchemaValueSelect';
import { ValueEditor } from './ValueEditor';
import styles from '../Hybridflow.module.css';

const emptyValues: GroupValues = {};
const objectSchema: JsonSchema = { type: 'object' };
interface Draft {
    text: string;
    error?: string;
    savedValues?: GroupValues;
}

interface ValuesEdit {
    draft: Draft;
    values: GroupValues;
}

export const GroupValuesEditor: React.FC<{
    group: ContextGroup;
    label: string;
    save: (patch: GroupValuesPatch) => Promise<boolean>;
}> = ({ group, label, save }) => {
    const values = group.values ?? emptyValues;
    const catalog = useSchemaValues();
    const [pendingType, setPendingType] = useState<string>();
    const valuesType = pendingType ?? group.valuesType ?? '';
    const definition = catalog.definition(valuesType);
    const [draft, setDraft] = useState<Draft | null>(null);
    // Diff against the values the editor showed when editing began, including its own saves.
    const baseline = useRef(values);
    const writer = useDraftWriter<{ edit: ValuesEdit }>(async ({ edit }) => {
        const patch = diffGroupValues(baseline.current, edit.values);
        const saved = !patch || await save(patch);
        if (saved) baseline.current = edit.values;
        setDraft(current => {
            if (current !== edit.draft) return current;
            return saved
                ? { text: current.text, savedValues: edit.values }
                : { text: current.text, error: 'Values could not be saved.' };
        });
    }, cause => {
        setDraft(current => current && { ...current, error: String(cause) });
    });

    const onChange = (text: string) => {
        if (!draft || draft.savedValues) baseline.current = values;
        const parsed = parseGroupValues(text);
        if ('error' in parsed) {
            writer.discard('edit');
            setDraft({ text, error: parsed.error });
            return;
        }
        const next = { text };
        setDraft(next);
        writer.schedule({ edit: { draft: next, values: parsed.values } });
    };

    const showDraft = draft && (!draft.savedValues || equalGroupValues(draft.savedValues, values));
    return (
        <section className={styles.groupSection} aria-label="Values">
            <div className={styles.groupSectionHeader}>
                <Tooltip title={<><strong>Values type</strong>: Choose a schema for these values, or use free JSON.</>} trigger={['hover', 'focus']}>
                <SchemaValueSelect
                    catalog={catalog}
                    className={styles.valuesTypeSelect}
                    aria-label="Values type"
                    untypedLabel="Free JSON"
                    unavailableLabel="Unavailable schema"
                    value={valuesType}
                    disabled={pendingType !== undefined}
                    onChange={type => {
                        setPendingType(type);
                        void save({ valuesType: type }).finally(() => setPendingType(undefined));
                    }}
                    classNames={{ popup: { root: styles.compactOptions } }}
                /></Tooltip>
            </div>
            {catalog.loadFailed && <div role="alert">Could not load value types</div>}
            <ValueEditor key={valuesType} value={showDraft ? draft.text : JSON.stringify(values, null, 2)}
                onChange={onChange} error={draft?.error} typed={!!valuesType} label={label + ' values'}
                jsonLabel={label + ' values (JSON)'} objectOnly schema={valuesType ? definition?.value as JsonSchema | undefined : objectSchema} uiSchema={definition?.uiSchema}
                retry={catalog.reload} loading={catalog.loading} />
        </section>
    );
};
