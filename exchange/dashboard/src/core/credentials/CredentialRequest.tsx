import type { CredentialEntry, CredentialRequester } from 'kiao-worker';
import styles from './CredentialStore.module.css';

function requesterLabel(requester: CredentialRequester, all: CredentialRequester[]) {
    const { kind, id, name } = requester;
    const ambiguous = id && name && all.some(other => other.kind === kind && other.name === name && other.id !== id);
    const label = ambiguous ? `${name} (${id})` : name || id || 'Name unavailable';
    switch (kind) {
        case 'service': return label;
        case 'harness': return `Host sign-in · ${label}`;
        case 'project': return `Project ${label} · .kiao-credentials.json`;
        case 'execution-profile': return `Execution profile · ${label}`;
        case 'pi-profile': return `Pi profile · ${label}`;
        case 'git': return label;
        case 'bitbucket-card': return `Hybridflow cards · ${label}`;
        case 'agent': return `Agent · ${label}`;
        default: return label;
    }
}

function Declarations({ requesters }: { requesters: CredentialRequester[] }) {
    if (!requesters.some(source => source.integration)) {
        return <div>
            <strong>Requested by</strong>
            <ul aria-label="Requesters">{requesters.map((source, index) =>
                <li key={index}>{requesterLabel(source, requesters)}{source.purpose && <p>{source.purpose}</p>}</li>)}</ul>
        </div>;
    }

    // Several publications can describe the same use. Keep the agent names
    // together under that integration, including in the named connection form.
    const groups = new Map<string, CredentialRequester[]>();
    for (const source of requesters) {
        const key = JSON.stringify([source.integration, source.purpose]);
        const group = groups.get(key);
        if (group) group.push(source);
        else groups.set(key, [source]);
    }
    return <>{Array.from(groups, ([key, group]) => {
        const { integration, purpose } = group[0];
        return <div key={key}>
            <strong>{integration} · Declared by</strong>
            <ul aria-label={`Agents declaring ${integration}`}>
                {group.map((source, index) => <li key={index}>{requesterLabel(source, requesters)}</li>)}
            </ul>
            <p>{purpose ? `Example use · ${purpose}` : 'No specific operation is described.'}</p>
        </div>;
    })}</>;
}

export function CredentialRequest({ entry, draft, configured }: { entry: CredentialEntry; draft: boolean; configured: boolean }) {
    const { demand, requesters, unavailableSources, description } = entry;
    const incomplete = !!unavailableSources?.length || demand === 'unknown';
    let origin;
    if (demand === 'none') {
        origin = <p>No current request was found. {configured
            ? 'The saved values remain in the store.' : 'You can prepare this credential in advance.'}</p>;
    } else if (demand !== 'unknown') {
        if (requesters?.length) origin = <Declarations requesters={requesters} />;
        else if (!draft) origin = <p>{demand === 'declared'
            ? 'A request is active. The requester is unspecified.' : 'Requester information is unavailable.'}</p>;
    }
    return <div className={styles.request} role="group" aria-label="Access request">
        {origin}
        {incomplete && <p>Could not check {demand === 'declared' && 'all '}{unavailableSources?.join(' or ') || 'the source of this request'}. Refresh connections to try again.</p>}
        {description?.trim() ? <p className={styles.description}>{description}</p>
            : !requesters?.some(source => source.purpose) && <p>No purpose was provided.</p>}
        {entry.connection && <p>A dependency indicates a possible need. Access to a named connection requires an approved contract and a separate grant in the execution profile.</p>}
    </div>;
}
