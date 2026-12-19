import React from 'react';
import { UnorderedListOutlined, AppstoreOutlined } from '@ant-design/icons';
import { IconRadioGroup } from '../../ui-foundation/toolbar/IconRadioGroup';
import { useViewMode, ViewMode } from './ViewMode-ctx';
import { useFileBrowsingPersistenceContext } from '../core/FileBrowsingPersistence-ctx';

export const ViewModeSwitch: React.FC = () => {
    const { currentPath } = useFileBrowsingPersistenceContext();
    const { mode, setMode } = useViewMode(currentPath);

    return (
        <IconRadioGroup<ViewMode>
            label="Folder view"
            value={mode}
            onChange={setMode}
            data-testid="view-mode-switch"
            options={[
                {
                    value: 'details',
                    className: 'cms-view-mode-details',
                    label: 'Details',
                    icon: <UnorderedListOutlined />,
                },
                {
                    value: 'grid',
                    className: 'cms-view-mode-grid',
                    label: 'Grid',
                    icon: <AppstoreOutlined />,
                },
            ]}
        />
    );
};
