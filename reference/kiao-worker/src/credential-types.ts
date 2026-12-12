export type CredentialFieldName = 'user' | 'secret' | 'url' | 'hostKey';

export interface CredentialField {
    name: CredentialFieldName;
    label: string;
    optional?: boolean;
    multiline?: boolean;
    pattern?: string;
    message?: string;
}

export interface CredentialEntry {
    id: string;
    name: string;
    fields: CredentialField[];
    user?: string;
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
    manifestError?: string;
}

export type CredentialPatch = Partial<Record<CredentialFieldName, string>> & { allowSystemScripts?: boolean; allowGitPush?: boolean };
