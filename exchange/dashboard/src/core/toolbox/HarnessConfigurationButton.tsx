import { SettingOutlined } from '@ant-design/icons';
import { useToolsMenu } from '../dashboard-ui/application-controls/ToolsMenu-ctx';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { harnessPanelId } from './panelIds';

export const HarnessConfigurationButton = ({ harness }: { harness: string }) => {
    const tools = useToolsMenu();
    const id = harnessPanelId(harness);
    const panel = tools?.items.find(item => item.id === id)?.panel;
    const openPanel = tools?.openPanel;
    if (!panel || !openPanel) return null;

    return <IconButton
        label={`Configure ${panel.label ?? harness}`}
        tooltip
        icon={<SettingOutlined aria-hidden />}
        onClick={() => openPanel({ ...panel, id })}
    />;
};
