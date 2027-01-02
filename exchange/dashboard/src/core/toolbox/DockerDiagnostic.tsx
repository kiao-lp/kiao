import type { ToolboxComponent, ToolboxDockerStatus } from 'kiao-worker';
import { Link } from 'react-router-dom';
import { ToolPanelLink } from '../dashboard-ui/application-controls/ToolsMenu-ctx';
import { useManualNavigation } from '../user-manual/manualNavigation';
import { TOOLBOX_PANEL_TITLE, TOOLBOX_TAB_ID } from './panelIds';

export const dockerStatusLabels: Record<ToolboxDockerStatus, string> = {
    'unsupported': 'Unsupported Docker setup',
    'client-missing': 'Client missing',
    'daemon-unavailable': 'Daemon unavailable',
    'access-denied': 'Access denied',
    'image-missing': 'Probe image missing',
    'workspace-failed': 'Workspace check failed',
    'control-failed': 'Control directory check failed',
    'probe-failed': 'Launch check failed',
    'ready': 'Usable by the worker',
};

const dockerGuide = 'deep-dive/kiao-docker.md';
const setup = `${dockerGuide}#connect-the-worker-to-docker-engine-on-linux`;
const nativeSetup = 'deep-dive/kiao-executable.md#docker-engine-for-the-worker';
const guides: Partial<Record<ToolboxDockerStatus, { label: string; page: string }>> = {
    'unsupported': { label: 'See supported Docker settings', page: nativeSetup },
    'client-missing': { label: 'Set up the Docker client', page: nativeSetup },
    'daemon-unavailable': { label: 'Configure Docker access', page: setup },
    'access-denied': { label: 'Check Docker permissions', page: `${dockerGuide}#docker-socket-access` },
    'workspace-failed': { label: 'Configure the DCMS mount', page: setup },
    'control-failed': { label: 'Configure the private control directory', page: setup },
};

export function DockerDiagnosticHelp({ component, canInstall, linkToToolbox }: {
    component: ToolboxComponent;
    canInstall: boolean;
    linkToToolbox?: boolean;
}) {
    const { target, state } = useManualNavigation();
    const status = component.dockerStatus;
    const installHere = status === 'client-missing' && canInstall;
    const guide = status && !installHere ? guides[status] : undefined;
    return <>
        {component.reason && <div>{component.reason}</div>}
        {installHere && linkToToolbox && <ToolPanelLink id={TOOLBOX_TAB_ID}>Open {TOOLBOX_PANEL_TITLE}</ToolPanelLink>}
        {guide && <Link to={target(guide.page)} state={state}>{guide.label}</Link>}
    </>;
}
