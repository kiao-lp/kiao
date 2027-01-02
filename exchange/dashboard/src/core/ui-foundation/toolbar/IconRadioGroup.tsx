import type { ReactNode } from 'react';
import { Radio } from 'antd';
import { Tooltip } from '../feedback/Tooltip';
import './IconRadioGroup.css';

interface IconRadioGroupProps<Value extends string> {
    label: string;
    value: Value;
    options: readonly { value: Value; label: string; icon: ReactNode; className?: string }[];
    onChange: (value: Value) => void;
    'data-testid'?: string;
}

export function IconRadioGroup<Value extends string>({
    label, value, options, onChange, ...props
}: IconRadioGroupProps<Value>) {
    return (
        <Radio.Group {...props} className="kiao-icon-radio-group" aria-label={label} size="small" value={value}>
            {options.map(option => (
                <Tooltip key={option.value} title={<strong>{option.label}</strong>} trigger={['hover', 'focus']}>
                    <Radio.Button value={option.value} aria-label={option.label} className={option.className}
                        onChange={() => onChange(option.value)}>
                        <span aria-hidden="true">{option.icon}</span>
                    </Radio.Button>
                </Tooltip>
            ))}
        </Radio.Group>
    );
}
