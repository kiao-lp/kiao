export interface SystemScriptFields {
    script?: string;
    timeoutSeconds?: number;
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

export const readSystemScript = ({ script, timeoutSeconds, environment }: {
    script?: unknown;
    timeoutSeconds?: unknown;
    environment?: unknown;
}) => ({
    script: typeof script === 'string' ? script : '',
    timeoutSeconds: isScriptTimeout(timeoutSeconds) ? timeoutSeconds : 300,
    environment: readEnvironment(environment),
});
