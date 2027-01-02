import { useState } from 'react';
import { CodeOutlined } from '@ant-design/icons';
import { IconButton, NameDialog, useDashboardConfig } from '@kiao-dashboard-core';
import type { ContainerProfileEntry } from 'kiao-worker';
import { useTerminalSessions } from './TerminalSessions';

export function ProfileTerminalAction({ entry, disabled }: { entry: ContainerProfileEntry; disabled: boolean }) {
    const { chatEnabled } = useDashboardConfig();
    const { createProfileTerminal } = useTerminalSessions();
    const [selected, setSelected] = useState<ContainerProfileEntry>();
    const mounts = selected?.profile.mounts;
    const rootTarget = mounts?.find(mount => mount.source === '/')?.target;
    if (!chatEnabled) return null;

    return <>
        <IconButton label="Test in terminal" icon={<CodeOutlined />} disabled={disabled}
            tooltip={<><strong>Test in terminal</strong>: {disabled
                ? <>Save the profile to test the <strong>current settings</strong>.</>
                : <>Open an <strong>interactive shell</strong> with this profile.</>}</>}
            onClick={() => setSelected(entry)} />
        {selected && <NameDialog open title={`Test “${selected.profile.id}” in a terminal`} okText="Open terminal"
            label="Task folder" placeholder="Task folder" allowEmpty
            description={rootTarget ? `Leave Task folder empty to start in ${rootTarget}.` : mounts?.length
                ? 'Leave Task folder empty to start in /workspace. Task subfolder mounts then use the DCMS root as their parent.'
                : 'The shell starts in /workspace. Add a mount to make a DCMS folder available in the container.'}
            inputTooltip={<><strong>Task folder</strong>: Enter a <strong>DCMS folder</strong> to resolve task subfolder mounts. When a mount covers that folder, the shell starts at its container path.</>}
            onSubmit={folder => createProfileTerminal(selected, folder)} onClose={() => setSelected(undefined)} />}
    </>;
}
