import { useState } from 'react';
import { Form, Input, InputNumber, Modal, Select } from 'antd';
import type { CardTestDefinition, CardTestExpectations } from 'kiao-worker';
import type { FlowNode } from '../boardContent';
import { newId } from '../boardContent';
import { ContainerProfileSelect } from './ContainerProfileSelect';

interface TestFields {
    name: string;
    description: string;
    containerProfile?: string;
    input: string;
    variables: string;
    output: string;
    schema: string;
    cel: string;
    criteria?: string;
    exitCode?: number;
    status?: CardTestExpectations['status'];
}

const format = (value: unknown) => value === undefined ? '' : JSON.stringify(value, null, 2);
const readJSON = (text?: string): unknown => text?.trim() ? JSON.parse(text) : undefined;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const jsonRule = (kind: 'value' | 'object' | 'schema') => ({
    async validator(_: unknown, text?: string) {
        let value: unknown;
        try {
            value = readJSON(text);
        } catch {
            throw new Error('Enter valid JSON.');
        }
        if (value === undefined || kind === 'value' || isObject(value) || (kind === 'schema' && typeof value === 'boolean')) return;
        throw new Error(kind === 'schema' ? 'Enter a JSON Schema object or boolean.' : 'Enter a JSON object.');
    },
});

export function CardTestEditor({ node, test, onClose, onSave }: {
    node: FlowNode;
    test?: CardTestDefinition;
    onClose: () => void;
    onSave: (definition: CardTestDefinition) => Promise<boolean>;
}) {
    const [form] = Form.useForm<TestFields>();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const statusOptions = ['done', 'blocked', 'error'].map(value => ({ value, label: value, title: '' }));
    const expect = test?.expect;
    async function save(fields: TestFields) {
        setSaving(true);
        setError('');
        try {
            const saved = await onSave({
                id: test?.id ?? newId(), name: fields.name.trim(), description: fields.description?.trim() || undefined,
                input: readJSON(fields.input), variables: readJSON(fields.variables) as CardTestDefinition['variables'],
                containerProfile: fields.containerProfile,
                expect: {
                    schema: readJSON(fields.schema) as CardTestExpectations['schema'],
                    output: readJSON(fields.output), cel: fields.cel?.split('\n').map(line => line.trim()).filter(Boolean),
                    exitCode: fields.exitCode ?? undefined, status: fields.status, criteria: fields.criteria?.trim() || undefined,
                },
            });
            if (saved) onClose();
            else setError('The test could not be saved. Check the board and try again.');
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            setSaving(false);
        }
    }
    return <Modal open title={test ? 'Edit test' : 'Add test'} okText={test ? 'Apply' : 'Add test'}
        onCancel={onClose} onOk={() => form.submit()} confirmLoading={saving}
        closable={!saving} mask={{ closable: false }} keyboard={!saving} cancelButtonProps={{ disabled: saving }}
        styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}>
        <Form form={form} layout="vertical" disabled={saving} onFinish={save} initialValues={{
            name: test?.name, description: test?.description, containerProfile: test?.containerProfile,
            input: format(test?.input), variables: format(test?.variables), output: format(expect?.output),
            schema: format(expect?.schema), cel: expect?.cel?.join('\n') ?? '', criteria: expect?.criteria, exitCode: expect?.exitCode, status: expect?.status,
        }}>
            <Form.Item name="name" label="Test name" rules={[{ required: true, whitespace: true }, {
                async validator(_, value?: string) {
                    if (value && node.tests?.some(item => item.id !== test?.id &&
                        item.name.toLowerCase() === value.trim().toLowerCase())) throw new Error('Choose a name unique to this card.');
                },
            }]}>
                <Input autoFocus />
            </Form.Item>
            <Form.Item name="description" label="Description">
                <Input.TextArea autoSize />
            </Form.Item>
            <Form.Item name="containerProfile">
                <ContainerProfileSelect inherit={{ profile: node.containerProfile ?? '', onSelect: () => form.setFieldValue('containerProfile', undefined) }}
                    disabled={saving} onChange={value => form.setFieldValue('containerProfile', value)} />
            </Form.Item>
            <Form.Item name="input" label="JSON input" rules={[jsonRule('value')]}>
                <Input.TextArea autoSize spellCheck={false} placeholder='{"name": "Ada"}' />
            </Form.Item>
            <Form.Item name="variables" label="Context variables (JSON)" rules={[jsonRule('object')]}>
                <Input.TextArea autoSize spellCheck={false} placeholder='{"language": "en"}' />
            </Form.Item>
            <Form.Item name="output" label="Expected JSON output" rules={[jsonRule('value')]}>
                <Input.TextArea autoSize spellCheck={false} />
            </Form.Item>
            <Form.Item name="schema" label="Expected JSON Schema" rules={[jsonRule('schema')]}>
                <Input.TextArea autoSize spellCheck={false} />
            </Form.Item>
            <Form.Item name="cel" label="CEL conditions" extra="One condition per line. Use input, context, output, exitCode or status.">
                <Input.TextArea autoSize spellCheck={false} />
            </Form.Item>
            {node.type === 'system-script' ? <Form.Item name="exitCode" label="Expected exit code">
                <InputNumber min={0} max={255} precision={0} />
            </Form.Item> : <Form.Item name="status" label="Expected AI status">
                <Select allowClear options={statusOptions} />
            </Form.Item>}
            <Form.Item name="criteria" label="AI evaluation criteria" extra="Used by an evaluator when one is selected for a campaign."
                rules={[{ async validator(_, text?: string) {
                    if (text && new TextEncoder().encode(text.trim()).length > 4096) throw new Error('Shorten the criteria to 4096 bytes.');
                } }]}>
                <Input.TextArea autoSize />
            </Form.Item>
            {error && <div role="alert">{error}</div>}
        </Form>
    </Modal>;
}
