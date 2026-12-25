import { useId, useRef } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Radio, Select } from 'antd';
import { BulbOutlined, CheckOutlined, DeleteOutlined, PictureOutlined, PlusOutlined } from '@ant-design/icons';
import type { HarnessProfileConnection, HarnessProfileModel, HarnessProfileSecret } from 'kiao-worker';
import { CardList, CardListItem } from '../ui-foundation/layout/CardList';
import { ProfileControl } from './ProfileControl';
import { endpointProblem, PI_THINKING_LEVELS, thinkingLevelOffered } from './profileEditing';
import styles from './HarnessProfiles.module.css';

const apiFormats = [
    { value: 'openai-completions', label: 'OpenAI Chat Completions', title: '' },
    { value: 'openai-responses', label: 'OpenAI Responses', title: '' },
    { value: 'anthropic-messages', label: 'Anthropic Messages', title: '' },
    { value: 'google-generative-ai', label: 'Google Generative AI', title: '' },
];

export function ProfileConnectionEditor({
    connection, index, expanded, expandedModel, defaultModel, secrets, secretConfigured, disabled,
    onToggle, onExpandModel, onChange, onDefault, onRemove, onAddKey,
}: {
    connection: HarnessProfileConnection;
    index: number;
    expanded: boolean;
    expandedModel?: number;
    defaultModel?: string;
    secrets: HarnessProfileSecret[];
    secretConfigured: boolean;
    disabled: boolean;
    onToggle: () => void;
    onExpandModel: (index?: number) => void;
    onChange: (connection: HarnessProfileConnection) => void;
    onDefault: (model: string) => void;
    onRemove: () => void;
    onAddKey: () => void;
}) {
    const id = useId();
    const addModel = useRef<HTMLButtonElement>(null);
    const number = index + 1;
    const update = (patch: Partial<HarnessProfileConnection>) => onChange({ ...connection, ...patch });
    const updateModel = (at: number, patch: Partial<HarnessProfileModel>) => update({ models: connection.models.map((model, i) => i === at ? { ...model, ...patch } : model) });
    // Levels the model does not list keep Pi's default; null hides one, a name sends it.
    const toggleLevel = (at: number, level: string, supported: boolean) => {
        const levels = { ...connection.models[at].thinkingLevelMap };
        if (!supported) levels[level] = null;
        else if (levels[level] == null) levels[level] = level;
        updateModel(at, { thinkingLevelMap: levels });
    };
    const removeModel = (at: number) => {
        update({ models: connection.models.filter((_, i) => i !== at) });
        if (expandedModel === at) onExpandModel();
        else if (expandedModel !== undefined && expandedModel > at) onExpandModel(expandedModel - 1);
        addModel.current?.focus();
    };
    const endpoint = endpointProblem(connection);
    const environmentKey = connection.secretRef?.startsWith('env:');
    const missingKey = connection.secretRef?.startsWith('private:') && !secrets.some(secret => secret.reference === connection.secretRef);
    const keyUnavailable = !!connection.secretRef && !secretConfigured;
    return <CardListItem name={connection.provider || `Connection ${number}`} expanded={expanded} onToggle={onToggle}
        status={keyUnavailable ? 'Key missing' : undefined}
        menuDisabled={disabled} menuItems={[{ key: 'remove', label: 'Remove connection', icon: <DeleteOutlined aria-hidden />, danger: true, onClick: onRemove }]}>
        <div className="kiao-list-item-groups">
            <div className="kiao-form-stack" role="group" aria-label="Connection settings">
                <div className={`kiao-form-row ${styles.compactFields}`}>
                    <ProfileControl label="Connection name" required help={<>Give this provider or account a <strong>unique name</strong>.</>}>
                        <Input size="small" aria-label={`Provider ${number}`} placeholder="Connection name" value={connection.provider}
                            required autoFocus={!connection.provider} onChange={event => update({ provider: event.target.value })} />
                    </ProfileControl>
                    <ProfileControl label="API format">
                        <Select size="small" aria-label={`API protocol ${number}`} value={connection.api} options={apiFormats}
                            onChange={api => update({ api })} />
                    </ProfileControl>
                </div>
                <ProfileControl label="API base URL" required help={<>Enter the provider’s <strong>base URL</strong>. Pi adds the request path.</>}>
                    <Input size="small" aria-label={`Endpoint ${number}`} placeholder="API base URL" value={connection.baseUrl} required
                        status={endpoint ? 'warning' : undefined} aria-describedby={endpoint ? `${id}-endpoint` : undefined}
                        onChange={event => update({ baseUrl: event.target.value })} />
                </ProfileControl>
                {endpoint && <Alert type="warning" showIcon title={<span id={`${id}-endpoint`}>{endpoint}</span>}
                    action={<Button size="small" onClick={() => update({ baseUrl: connection.baseUrl.replace(/\/(chat\/completions|responses)\/?$/, '') })}>Use base URL</Button>} />}
                <div className={`kiao-form-row ${styles.controlRow}`}>
                    <ProfileControl label="API key" help={<>Choose a <strong>stored key</strong> or an <strong>environment variable</strong> on the runner.</>}>
                        <Select size="small" aria-label={`API key ${number}`} value={environmentKey ? 'env' : connection.secretRef || ''}
                            options={[
                                { value: '', label: 'No API key (local API)', title: '' },
                                ...secrets.map(secret => ({ value: secret.reference, label: `${secret.id} · ${secret.preview}`, title: '' })),
                                ...(missingKey ? [{ value: connection.secretRef!, label: `${connection.secretRef!.slice(8)} (not stored)`, title: '' }] : []),
                                { value: 'env', label: 'Environment variable (advanced)', title: '' },
                            ]}
                            onChange={value => update({ secretRef: value === 'env' ? 'env:' : value })} />
                    </ProfileControl>
                    <Button size="small" type="text" icon={<PlusOutlined aria-hidden />} onClick={onAddKey}>Add API key</Button>
                </div>
                {environmentKey && <ProfileControl label="Environment variable" required help={<>Set this variable on the <strong>runner</strong> that executes Pi.</>}>
                    <Input size="small" aria-label={`Environment variable ${number}`} placeholder="Environment variable" value={connection.secretRef!.slice(4)}
                        required onChange={event => update({ secretRef: `env:${event.target.value}` })} />
                </ProfileControl>}
            </div>
            <div className="kiao-form-stack">
                {!!connection.models.length && <CardList label="Models">
                    {connection.models.map((model, at) => {
                        const modelValue = `${connection.provider}/${model.id}`;
                        const modelNumber = `${number}.${at + 1}`;
                        const isDefault = !!model.id && defaultModel === modelValue;
                        return <CardListItem key={at} name={model.id || `Model ${at + 1}`}
                            expanded={expandedModel === at} onToggle={() => onExpandModel(expandedModel === at ? undefined : at)}
                            status={isDefault && <ProfileControl label="Default model">
                                <CheckOutlined aria-label="Default model" tabIndex={0} />
                            </ProfileControl>}
                            actions={<ProfileControl label="Use by default" help={model.id.trim()
                                ? <>Use this model for turns <strong>without a model selection</strong>.</> : <>Enter a <strong>model ID</strong> first.</>}>
                                <Radio aria-label={`Use ${model.id || `model ${modelNumber}`} by default`} name={`${id}-default-model`} value={modelValue}
                                    checked={isDefault} disabled={disabled || !model.id.trim()} onChange={() => onDefault(modelValue)} />
                            </ProfileControl>}
                            menuDisabled={disabled} menuItems={[{ key: 'remove', label: 'Remove model', icon: <DeleteOutlined aria-hidden />, danger: true, onClick: () => removeModel(at) }]}>
                            <div className="kiao-list-item-groups">
                                <ProfileControl label="Model ID" required help={<>Enter the <strong>ID supplied by your provider</strong>.</>}>
                                    <Input size="small" aria-label={`Model ${modelNumber}`} placeholder="Model ID" value={model.id}
                                        required autoFocus={!model.id} onChange={event => updateModel(at, { id: event.target.value })} />
                                </ProfileControl>
                                <div className="kiao-form-stack" role="group" aria-label="Model capabilities and limits">
                                    <div className="kiao-form-row">
                                        <ProfileControl label="Supports reasoning">
                                            <BulbOutlined aria-hidden />
                                            <Checkbox aria-label="Supports reasoning" checked={model.reasoning}
                                                onChange={event => updateModel(at, { reasoning: event.target.checked })} />
                                        </ProfileControl>
                                        <ProfileControl label="Accepts images">
                                            <PictureOutlined aria-hidden />
                                            <Checkbox aria-label="Accepts images" checked={model.input?.includes('image')}
                                                onChange={event => updateModel(at, { input: event.target.checked ? ['text', 'image'] : ['text'] })} />
                                        </ProfileControl>
                                    </div>
                                    {model.reasoning && <div className="kiao-form-row" role="group" aria-label="Reasoning levels">
                                        {PI_THINKING_LEVELS.map(level => <ProfileControl key={level.value} label={`${level.label} reasoning`}>
                                            <Checkbox aria-label={`${level.label} reasoning ${modelNumber}`}
                                                checked={thinkingLevelOffered(model, level.value)} onChange={event => toggleLevel(at, level.value, event.target.checked)} />
                                        </ProfileControl>)}
                                    </div>}
                                    <div className={`kiao-form-row ${styles.compactFields}`}>
                                        <ProfileControl label="Context window" help={<>Set the <strong>total token limit</strong>. Leave empty for Pi’s default.</>}>
                                            <InputNumber size="small" aria-label={`Context window ${modelNumber}`} placeholder="Context tokens" min={1} precision={0}
                                                value={model.contextWindow} onChange={value => updateModel(at, { contextWindow: value ?? undefined })} />
                                        </ProfileControl>
                                        <ProfileControl label="Maximum output" help={<>Set the <strong>output token limit</strong>. Leave empty for Pi’s default.</>}>
                                            <InputNumber size="small" aria-label={`Output limit ${modelNumber}`} placeholder="Output tokens" min={1} precision={0}
                                                value={model.maxTokens} onChange={value => updateModel(at, { maxTokens: value ?? undefined })} />
                                        </ProfileControl>
                                    </div>
                                </div>
                            </div>
                        </CardListItem>;
                    })}
                </CardList>}
                <div><Button ref={addModel} size="small" type="text" icon={<PlusOutlined aria-hidden />} onClick={() => {
                    onExpandModel(connection.models.length);
                    update({ models: [...connection.models, { id: '', reasoning: false, input: ['text'] }] });
                }}>Add model</Button></div>
            </div>
        </div>
    </CardListItem>;
}
