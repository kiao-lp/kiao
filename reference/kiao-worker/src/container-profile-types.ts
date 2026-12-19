export interface ContainerProfileMount {
    folder?: string;
    source?: string;
    target?: string;
    access: 'ro' | 'rw';
}

export interface ContainerProfileGrant {
    transport: string;
    destination: string;
    resource: string;
    operation: string;
    credential: string;
}

export interface ContainerProfile {
    id: string;
    image: string;
    mounts?: ContainerProfileMount[];
    inheritEnv?: string[];
    scriptEnv?: string[];
    channels?: ContainerProfileGrant[];
    agentHarnesses?: string[];
    httpGrants?: {
        approval: { integration: string; commit: string; contractSha256: string; manifestSha256: string };
        operationId: string;
        resource: Record<string, unknown>;
        connection: string;
        parameterValues?: Record<string, unknown[]>;
        redirectTargets?: { url: string; signedQuery?: string[]; connectionAuth?: boolean }[];
    }[];
    turnTimeoutSeconds?: number;
}

export interface ContainerProfileEntry {
    profile: ContainerProfile;
    revision: string;
}
