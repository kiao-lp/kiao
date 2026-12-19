import React, { forwardRef } from 'react';
import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { Tooltip } from '../../ui-foundation/feedback/Tooltip';
import type { FileTreeRow } from './fileTreeModel';

export interface TreeItemProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onToggle'> {
    row: FileTreeRow;
    current: boolean;
    onToggle: (path: string) => void;
}

/** Rows share layout and expansion. Their host supplies navigation and commands. */
export const FileTreeItem = forwardRef<HTMLDivElement, TreeItemProps>(({ row, current, onToggle, children, ...props }, ref) =>
    <div {...props} ref={ref} role="treeitem" aria-level={row.depth + 1}
        aria-expanded={row.expandable ? row.expanded : undefined} aria-selected={current}
        data-current-row={current || undefined} data-row-path={row.path}
        className={`cms-nav-tree-row${current ? ' cms-nav-tree-row-current' : ''}`}
        style={{ paddingLeft: 4 + row.depth * 12 }}>
        {row.expandable ? <Tooltip title={<strong>{row.expanded ? 'Collapse folder' : 'Expand folder'}</strong>}>
            <span className="cms-nav-tree-switcher" aria-hidden="true"
                data-testid={row.isRoot ? 'nav-toggle-root' : `nav-toggle-${row.path}`}
                onClick={event => { event.stopPropagation(); onToggle(row.path); }}>
                {row.expanded ? <DownOutlined /> : <RightOutlined />}
            </span>
        </Tooltip> : <span className="cms-nav-tree-switcher" aria-hidden="true" />}
        {children}
    </div>);
FileTreeItem.displayName = 'FileTreeItem';
