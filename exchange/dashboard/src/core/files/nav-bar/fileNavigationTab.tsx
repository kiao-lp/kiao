import { ApartmentOutlined } from '@ant-design/icons';
import type { ToolBarTab } from 'src/core/dashboard-ui/toolbars/ToolBars-ctx';
import { FileNavigationTreeCmp } from './FileNavigationTree-cmp';
import { textFragmentOf } from '../../text-fragment/textDirective';

export const FILE_NAVIGATION_TREE_TAB_ID = 'file-navigation-tree';

/** The left column starts hidden; its banner toggle reveals the tree. */
export const fileNavigationTreeTab: ToolBarTab = {
    id: FILE_NAVIGATION_TREE_TAB_ID,
    title: 'File tree',
    icon: <ApartmentOutlined />,
    defaultBar: 'left',
    flush: true,
    render: () => <FileNavigationTreeCmp />,
    documentation: [{
        label: 'Using the file tree',
        page: `dcms/files.md${textFragmentOf([{ start: 'Open File tree to browse all the files' }])}`,
    }, {
        label: 'Move and resize panels',
        page: 'quick-guide/dashboard.md#arrange-panels',
    }],
};
