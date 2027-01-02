export interface CallOptions {
    startId?: string;
    value?: 'none' | 'description' | 'input';
    wait?: boolean;
}

export interface CallFields {
    call?: CallOptions;
}

export function readCall(type: string | undefined, raw: unknown): CallFields {
    if (type !== 'call' || !raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const { startId, value, wait } = raw as Record<string, unknown>;
    const call: CallOptions = {};
    if (typeof startId === 'string' && startId.trim()) call.startId = startId.trim();
    if (value === 'none' || value === 'description' || value === 'input') call.value = value;
    if (wait === true) call.wait = true;
    return { call };
}
