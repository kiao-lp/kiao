export type CredentialFieldName = 'user' | 'secret' | 'url' | 'hostKey' | 'connectionName';

export interface CredentialField {
    name: CredentialFieldName;
    label: string;
    optional?: boolean;
    readOnly?: boolean;
    multiline?: boolean;
    pattern?: string;
    message?: string;
}

/** Public declarations only. A dependency does not grant access to a named connection. */
export interface CredentialRequester {
    kind: 'service' | 'harness' | 'project' | 'execution-profile' | 'pi-profile' | 'git' | 'bitbucket-card' | 'agent';
    name?: string;
    id?: string;
    integration?: string;
    /** Specific use, in addition to the entry's general description. */
    purpose?: string;
}

export interface CredentialEntry {
    /** Set by catalogue reads, independently of secret presence and permissions. */
    demand?: 'declared' | 'none' | 'unknown';
    requesters?: CredentialRequester[];
    /** A live declaration can coexist with an incomplete check of another source. */
    unavailableSources?: string[];
    id: string;
    name: string;
    fields: CredentialField[];
    connection?: {
        name?: string;
        type: string;
        authScheme: string;
        mode: 'basic' | 'bearer' | 'graph' | 'xray';
        tokenUrl?: string;
    };
    user?: string;
    verifiedAccount?: string;
    url?: string;
    hostKey?: string;
    allowGitPush?: boolean;
    hasSecret: boolean;
    allowSystemScripts?: boolean;
    tested: boolean;
    acquire?: string;
    test?: string;
    scope?: 'shared' | 'local';
    description?: string;
    readOnly?: boolean;
}

export interface CredentialProcedure {
    id: string;
    kind: 'device' | 'code' | 'test';
    harness?: string;
    methods?: ('device' | 'api-key')[];
}

export interface CredentialCatalog {
    entries: CredentialEntry[];
    procedures: Record<string, CredentialProcedure>;
    templates: CredentialEntry[];
    /** Fixed IDs that can be configured before a component requests them. */
    available?: CredentialEntry[];
    discoveryWarnings?: string[];
    manifestError?: string;
    connectionError?: string;
}

export type CredentialPatch = Partial<Record<CredentialFieldName, string>> & { allowSystemScripts?: boolean; allowGitPush?: boolean };
