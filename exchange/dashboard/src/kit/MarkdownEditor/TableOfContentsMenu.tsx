import React, { useMemo } from 'react';
import { IconButton } from '@kiao-dashboard-core';
import { Dropdown } from 'antd';
import { OrderedListOutlined } from '@ant-design/icons';
import { markdownHeadings } from './tableOfContents';

export interface TableOfContentsMenuProps {
    /** Markdown source; the headings are read from it. */
    value: string;
    /** Called with the heading's 1-based source line when one is picked. */
    onNavigate: (line: number) => void;
}

/** Toolbar control: the document's headings in a menu, each jumping to its section. */
export const TableOfContentsMenu: React.FC<TableOfContentsMenuProps> = ({ value, onNavigate }) => {
    const headings = useMemo(() => markdownHeadings(value), [value]);

    return (
        <Dropdown
            trigger={['click']}
            autoFocus
            disabled={headings.length === 0}
            styles={{ menu: { minWidth: 220, maxWidth: 'min(400px, calc(100vw - 16px))', maxHeight: '70vh', overflowY: 'auto' } }}
            menu={{
                'aria-label': 'Table of Contents',
                items: headings.map(heading => ({
                    key: heading.line,
                    label: <span style={{ display: 'block', paddingInlineStart: (heading.level - 1) * 14,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{heading.text}</span>,
                    onClick: () => onNavigate(heading.line),
                })),
            }}
        >
            <IconButton
                label="Table of Contents"
                tooltip
                icon={<OrderedListOutlined />}
                disabled={headings.length === 0}
                style={{ opacity: headings.length === 0 ? 0.5 : 1 }}
            />
        </Dropdown>
    );
};
