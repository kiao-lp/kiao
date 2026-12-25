import { useState, type ReactNode } from 'react';
import { Select } from 'antd';
import { Tooltip } from '@kiao-dashboard-core';

import { colorSelectProps } from '../lib/color-select';

interface MindmapStyleSelectProps<Value> {
    name: string;
    value: Value | undefined;
    options: { value: Value; label: ReactNode; title?: string }[];
    onChange: (value: Value) => void;
    placeholder?: ReactNode;
    palette?: boolean;
}

export function MindmapStyleSelect<Value extends string | number>({
    name, value, options, onChange, placeholder, palette,
}: MindmapStyleSelectProps<Value>) {
    const [open, setOpen] = useState(false);
    const choices = options.map(({ value, label: preview, title }) => {
        const label = title ?? String(value);
        return { value, label, preview, 'aria-label': label };
    });
    const selected = choices.find(choice => choice.value === value);
    const currentLabel = selected?.label ?? value ?? 'Mixed colours';

    return (
        <Tooltip title={open ? null : <><strong>{name}</strong>: {currentLabel}</>}
            trigger={['hover', 'focus']}>
            <Select
                {...(palette ? colorSelectProps : {})}
                className="mindmap-style-select"
                aria-label={name}
                title=""
                size="small"
                suffixIcon={null}
                popupMatchSelectWidth={false}
                value={value}
                options={choices}
                placeholder={placeholder}
                labelRender={() => selected?.preview ?? value}
                optionRender={({ data }) => palette || typeof data.preview === 'string' ? data.preview : (
                    <span className="mindmap-style-option">
                        <span aria-hidden="true">{data.preview}</span>
                        {data.label}
                    </span>
                )}
                onChange={onChange}
                onOpenChange={setOpen}
            />
        </Tooltip>
    );
}
