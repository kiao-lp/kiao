export const SCRIPT_TYPES = {
    system: { label: 'System', path: 'script.sh', placeholder: 'Shell script' },
    python: { label: 'Python', path: 'script.py', placeholder: 'Python script' },
    nodejs: { label: 'Node.js', path: 'script.js', placeholder: 'Node.js script' },
} as const;
export type ScriptType = keyof typeof SCRIPT_TYPES;

export const isScriptType = (value: unknown): value is ScriptType =>
    typeof value === 'string' && Object.hasOwn(SCRIPT_TYPES, value);

function readScriptType(value: unknown): ScriptType {
    if (value === undefined || value === '') return 'system';
    if (isScriptType(value)) return value;
    throw new Error('Unsupported script type. Choose System, Python or Node.js.');
}

export interface SystemScriptFields {
    scriptType?: ScriptType;
    script?: string;
    workingFolder?: string;
    timeoutSeconds?: number;
    containerProfile?: string;
    environment?: Record<string, string>;
}

export const MAX_SCRIPT_TIMEOUT_SECONDS = 2_147_483_647;

export const isScriptTimeout = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_SCRIPT_TIMEOUT_SECONDS;

export const isEnvironmentName = (name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

const readEnvironment = (source: unknown): Record<string, string> | undefined => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return undefined;
    const entries = Object.entries(source).filter(([name, value]) =>
        isEnvironmentName(name) && typeof value === 'string' && !value.includes('\0'));
    entries.sort(([a], [b]) => a.localeCompare(b));
    return entries.length ? Object.fromEntries(entries) : undefined;
};

const readContainerProfile = ({ containerProfile }: { containerProfile?: unknown }) =>
    typeof containerProfile === 'string' && containerProfile ? { containerProfile } : {};

export const readSystemScript = ({ scriptType, script, workingFolder, timeoutSeconds, environment, containerProfile }: {
    scriptType?: unknown;
    script?: unknown;
    workingFolder?: unknown;
    timeoutSeconds?: unknown;
    containerProfile?: unknown;
    environment?: unknown;
}) => ({
    scriptType: readScriptType(scriptType),
    script: typeof script === 'string' ? script : '',
    workingFolder: typeof workingFolder === 'string' ? workingFolder.trim() || undefined : undefined,
    timeoutSeconds: isScriptTimeout(timeoutSeconds) ? timeoutSeconds : 300,
    ...readContainerProfile({ containerProfile }),
    environment: readEnvironment(environment),
});

// Scripts and AI tasks both store an execution profile on the node.
export function readExecutionFields(type: string | undefined, source: Parameters<typeof readSystemScript>[0]) {
    if (type === 'system-script') return readSystemScript(source);
    if (type === 'ai') return readContainerProfile(source);
    return {};
}
