import { useId } from 'react';
import { Select, theme } from 'antd';
import { FormField, Tooltip } from '@kiao-dashboard-core';

// Compatibility applies across runners, including harnesses unavailable on this worker.
const agentHarnessOptions = [
    { value: 'claude', label: 'Claude Code' },
    { value: 'codex', label: 'Codex' },
    { value: 'muse', label: 'Muse' },
    { value: 'pi', label: 'Pi' },
    { value: 'vibe', label: 'Mistral Vibe' },
];

export const harnessLabelOf = (value: string) => agentHarnessOptions.find(option => option.value === value)?.label ?? value;

interface Props {
    value: string[];
    onChange: (harnesses: string[]) => void;
    disabled?: boolean;
}

export function SupportedHarnessesField({ value, onChange, disabled }: Props) {
    const { token } = theme.useToken();
    const id = useId();
    const label = 'Supported harnesses';
    const required = <span aria-hidden style={{ color: token.colorError }}>*</span>;
    const lastHarness = value.length === 1 ? value[0] : '';
    return <FormField htmlFor={id} label={<>{label}&nbsp;{required}</>}>
        <Tooltip title={<><strong>{label}</strong>. Choose where this agent <strong>can run</strong>. {required}</>}
            trigger={['hover', 'focus']}>
            <Select<string[]> id={id} mode="multiple" aria-required
                data-testid="agent-harnesses" value={value} disabled={disabled}
                options={agentHarnessOptions.map(option => ({ ...option, title: '', disabled: option.value === lastHarness }))}
                maxTagCount="responsive" maxTagPlaceholder={hidden => <span>+{hidden.length}</span>}
                onChange={next => { if (next.length) onChange(next); }} />
        </Tooltip>
    </FormField>;
}
