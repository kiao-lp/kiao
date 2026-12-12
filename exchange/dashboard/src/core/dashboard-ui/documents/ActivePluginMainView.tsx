import React from 'react';
import { useActivePluginContext } from '../../extensibility/ActivePlugin';

export const ActivePluginMainViewCmp: React.FC = () => {
    const { activeFileConfig } = useActivePluginContext();
    return activeFileConfig ? <activeFileConfig.mainView /> : <>No file or not supported</>;
};

