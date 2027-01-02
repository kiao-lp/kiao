import React, { useState, type ComponentProps } from 'react';
import { useAgents } from '../agentic-resources/Agents-ctx';
import { AgentMatrixDialog, type AgentChoice } from '../agentic-resources/components/AgentMatrixDialog';

import { ContainerProfileSelect } from '../components/ContainerProfileSelect';

type Props = Omit<ComponentProps<typeof AgentMatrixDialog>, 'agents' | 'agentsLoading' | 'error' | 'requireCommit' | 'onConfirm' | 'executionControl'> & {
    initialContainerProfile?: string;
    fixedContainerProfile?: boolean;
    onConfirm: (choice: AgentChoice, useDraft: boolean, containerProfile: string) => Promise<void>;
};

export const ChatAgentDialog: React.FC<Props> = ({ initialContainerProfile, fixedContainerProfile, harnesses, onConfirm, ...props }) => {
    const [selectedProfile, setProfile] = useState(initialContainerProfile ?? '');
    const profile = fixedContainerProfile ? initialContainerProfile ?? '' : selectedProfile;
    const [available, setAvailable] = useState<Record<string, string[]>>({});
    const { agents, loading, error } = useAgents();
    return (
        <AgentMatrixDialog {...props} agents={agents} agentsLoading={loading} error={error} requireCommit
            harnesses={profile ? harnesses.filter(harness => available[harness.value]?.includes(profile)) : harnesses}
            executionControl={busy => <ContainerProfileSelect harnesses={harnesses.map(harness => harness.value)}
                disabled={busy || fixedContainerProfile} value={profile} onChange={setProfile} onAvailability={setAvailable} />}
            onConfirm={(choice, draft) => onConfirm(choice, draft, profile)}
        />
    );
};
