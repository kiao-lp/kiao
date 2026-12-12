import React, { useState } from 'react';
import { Dropdown } from 'antd';
import { FileTextOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { KEEP_MENU_IN_VIEWPORT } from '../ui-foundation/interactions/menuPlacement';
import { useManualNavigation, type ManualTopic } from './manualNavigation';

export const ManualTopicsMenu: React.FC<{ topics: readonly ManualTopic[] }> = ({ topics }) => {
    const { go } = useManualNavigation();
    const [open, setOpen] = useState(false);
    if (topics.length === 0) return null;

    return <Dropdown
        {...KEEP_MENU_IN_VIEWPORT}
        autoFocus
        trigger={['click']}
        placement="bottomRight"
        open={open}
        onOpenChange={setOpen}
        menu={{ items: topics.map(({ label, page }) => ({
            key: page, label, icon: <FileTextOutlined aria-hidden />, onClick: () => {
                setOpen(false);
                go(page);
            },
        })) }}
    >
        <IconButton label="Panel documentation" tooltip icon={<QuestionCircleOutlined aria-hidden />}
            aria-haspopup="menu" aria-expanded={open} />
    </Dropdown>;
};
