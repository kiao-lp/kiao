import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, type MenuProps } from 'antd';
import { FileOutlined, FolderOutlined, MoreOutlined } from '@ant-design/icons';
import type { FileSource } from '../service/workerClient';
import { parentPath, type FileDto } from '../service';
import { ContextMenu, type ContextMenuPoint } from '../../ui-foundation/interactions/ContextMenu';
import { IconButton } from '../../ui-foundation/toolbar/IconButton';
import { InProgressFeedback } from '../../ui-foundation/feedback/InProgressFeedback';
import { FileTreeItem } from './FileTreeItem';
import { ROOT, type FileTreeRow } from './fileTreeModel';
import { useTreeCache } from './NavTreeStore-ctx';
import { useDirectoryTree } from './useFileTree';

export interface FileTreeProps {
    source: Pick<FileSource, 'listFiles'>;
    rootLabel: string;
    selectedPath?: string;
    onOpen: (path: string) => void;
    menuItems?: (entry: FileDto) => MenuProps['items'];
    revision?: number;
}

/** An embedded tree owns its expansion, focus and listings for the lifetime of its source. */
export function FileTree({ source, rootLabel, selectedPath, onOpen, menuItems, revision = 0 }: FileTreeProps) {
    const expansion = useState({ expanded: [ROOT] });
    const cache = useTreeCache();
    const { rows, toggle, expandTo, errors, retry, settling } = useDirectoryTree({ client: source, cache, expansion, revision });
    const [focused, setFocused] = useState(ROOT);
    const focusPath = rows.some(row => row.path === focused) ? focused : ROOT;
    const [menu, setMenu] = useState<{ entry: FileDto; point: ContextMenuPoint }>();
    const tree = useRef<HTMLDivElement>(null);
    useEffect(() => { if (selectedPath) expandTo(parentPath(selectedPath)); }, [selectedPath, expandTo]);

    const activate = (row: FileTreeRow) => {
        if (!row.file.isDirectory) onOpen(row.path);
        else if (row.expandable) toggle(row.path);
    };
    const openMenu = (entry: FileDto, target: HTMLElement) => {
        const rect = target.getBoundingClientRect();
        setMenu({ entry, point: { x: rect.left, y: rect.bottom } });
    };
    const keyDown = (event: React.KeyboardEvent<HTMLDivElement>, row: FileTreeRow, index: number) => {
        if (event.target !== event.currentTarget) return;
        const items = tree.current?.querySelectorAll<HTMLElement>('[role=treeitem]');
        switch (event.key) {
            case 'ArrowUp': items?.[Math.max(0, index - 1)]?.focus(); break;
            case 'ArrowDown': items?.[Math.min(rows.length - 1, index + 1)]?.focus(); break;
            case 'Home': items?.[0]?.focus(); break;
            case 'End': items?.[rows.length - 1]?.focus(); break;
            case 'ArrowLeft':
                if (row.expanded) toggle(row.path);
                else items?.[rows.findIndex(item => item.path === parentPath(row.path))]?.focus();
                break;
            case 'ArrowRight':
                if (row.expandable && !row.expanded) toggle(row.path);
                else if (row.expanded && rows[index + 1]?.depth > row.depth) items?.[index + 1]?.focus();
                break;
            case 'Enter': case ' ': activate(row); break;
            case 'ContextMenu': case 'F10':
                if ((event.key === 'F10' && !event.shiftKey) || !menuItems?.(row.file)?.length) return;
                openMenu(row.file, event.currentTarget);
                break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
    };

    return <>
        <div className="cms-nav-tree cms-embedded-file-tree" ref={tree} role="tree" aria-label="File tree" aria-busy={settling}>
            {rows.map((row, index) => {
                const actions = menuItems?.(row.file);
                const label = row.isRoot ? rootLabel : row.path.split('/').at(-1);
                return <FileTreeItem key={row.path} row={row} current={row.path === selectedPath} onToggle={toggle}
                    aria-label={row.path || rootLabel} tabIndex={row.path === focusPath ? 0 : -1}
                    onFocus={() => setFocused(row.path)} onClick={() => activate(row)}
                    onKeyDown={event => keyDown(event, row, index)} onContextMenu={event => {
                        if (!actions?.length) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setMenu({ entry: row.file, point: { x: event.clientX, y: event.clientY } });
                    }}>
                    <span className="cms-nav-tree-label" title={label}><span className="file-label">
                        {row.file.isDirectory ? <FolderOutlined /> : <FileOutlined />} {label}
                    </span></span>
                    {!!actions?.length && <span className="cms-tree-item-actions"><IconButton label={`Actions for ${label}`}
                        icon={<MoreOutlined />} tooltip={<strong>File actions</strong>} tabIndex={row.path === focusPath ? 0 : -1}
                        onClick={event => { event.stopPropagation(); openMenu(row.file, event.currentTarget); }} /></span>}
                </FileTreeItem>;
            })}
        </div>
        {settling && <InProgressFeedback label="Loading folders…" />}
        {rows.filter(row => row.expanded && Object.hasOwn(errors, row.path)).map(row =>
            <Alert key={row.path} type="error" title={`Could not read ${row.path || rootLabel}`} description={errors[row.path]}
                action={<Button size="small" onClick={() => retry(row.path, true)}>Retry</Button>} />)}
        {menu && <ContextMenu anchor={menu.point} autoFocus items={menuItems?.(menu.entry)} onClose={() => setMenu(undefined)} />}
    </>;
}
