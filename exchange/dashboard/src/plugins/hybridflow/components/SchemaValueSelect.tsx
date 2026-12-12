import React, { forwardRef, useEffect, useId, useState } from 'react';
import { Select, type RefSelectProps, type SelectProps } from 'antd';
import { useHybridflowClient } from '../service/HybridflowClient-ctx';
import { useHybridflow } from '../Hybridflow-ctx';
import { isSchemaValue } from '../valueType';
import type { SchemaValueDto } from '../service/types';

export function useSchemaValues(enabled = true) {
    const client = useHybridflowClient();
    const { content } = useHybridflow();
    const [refresh, setRefresh] = useState(0);
    const [schemas, setSchemas] = useState<SchemaValueDto[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);

    useEffect(() => {
        if (!client || !enabled) return;
        let cancelled = false;
        setLoading(true);
        client.schemaValues().then(list => {
            if (cancelled) return;
            setSchemas(list);
            setLoadFailed(false);
            setLoading(false);
        }, () => {
            if (cancelled) return;
            setLoadFailed(true);
            setLoading(false);
        });
        return () => { cancelled = true; };
    }, [client, enabled, refresh]);

    const definition = (id?: string) => {
        const local = content?.flowNodes.find(node => node.id === id);
        if (local) return isSchemaValue(local) && !local.archived ? local : undefined;
        return schemas.find(schema => schema.id === id);
    };
    return { schemas, definition, loading, loadFailed, reload: () => setRefresh(current => current + 1) };
}

interface SchemaValueSelectProps extends Omit<SelectProps<string>, 'options' | 'value'> {
    catalog: ReturnType<typeof useSchemaValues>;
    value: string;
    untypedLabel: string;
    unavailableLabel: string;
}

export const SchemaValueSelect = forwardRef<RefSelectProps, SchemaValueSelectProps>(({
    catalog, value, untypedLabel, unavailableLabel, ...props
}, ref) => {
    const id = useId();
    const { schemas, loading, loadFailed, reload } = catalog;
    const options = [
        { value: '', label: untypedLabel },
        ...schemas.map(schema => ({ value: schema.id, label: `${schema.boardName} / ${schema.title || 'Untitled value'}` })),
    ];
    if (value && !options.some(option => option.value === value)) {
        options.push({ value, label: unavailableLabel });
    }
    return (
        <Select<string>
            id={id}
            {...props}
            ref={ref}
            size="small"
            value={value}
            options={options.map(option => ({ ...option, title: '' }))}
            onOpenChange={open => { if (open) reload(); }}
            loading={loading}
            status={loadFailed ? 'error' : undefined}
            popupMatchSelectWidth={false}
            showSearch={{ optionFilterProp: 'label' }}
        />
    );
});

SchemaValueSelect.displayName = 'SchemaValueSelect';
