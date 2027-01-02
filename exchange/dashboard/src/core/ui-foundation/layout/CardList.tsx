import { useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { theme, type MenuProps } from 'antd';
import { MoreOutlined, RightOutlined } from '@ant-design/icons';
import { Tooltip } from '../feedback/Tooltip';
import { ContextMenu } from '../interactions/ContextMenu';
import { dispatchContextMenuAt } from '../interactions/useLongPress';
import { IconButton } from '../toolbar/IconButton';
import styles from './CardList.module.css';

export function CardList({ label, children }: { label: string; children: ReactNode }) {
    const { token } = theme.useToken();
    const typography = {
        fontFamily: token.fontFamily, fontSize: token.fontSize, lineHeight: token.lineHeight,
        '--card-list-monospace': token.fontFamilyCode,
    } as CSSProperties;
    return <ul aria-label={label} className={styles.list} style={typography}>{children}</ul>;
}

type CardListItemProps = {
    name: string;
    expanded?: boolean;
    onToggle?: () => void;
    toggleRef?: Ref<HTMLButtonElement>;
    hint?: ReactNode;
    status?: ReactNode;
    metadata?: ReactNode;
    actions?: ReactNode;
    menuItems?: MenuProps['items'];
    menuDisabled?: boolean;
    menuBusyLabel?: string;
    /** Preserve controls that participate in form validation while the detail is hidden. */
    keepMounted?: boolean;
    children?: ReactNode;
};

export function CardListItem({ name, expanded, onToggle, toggleRef, hint, status, metadata, actions,
    menuItems, menuDisabled, menuBusyLabel, keepMounted, children, ...dataAttributes }: CardListItemProps) {
    const id = useId();
    const more = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [alignRight, setAlignRight] = useState(false);
    const openingFromButton = useRef(false);
    const hasMenu = !!menuItems?.length;
    const disabled = menuDisabled || !!menuBusyLabel;

    function openAtButton() {
        const button = more.current;
        if (!button) return;
        const { right, bottom } = button.getBoundingClientRect();
        openingFromButton.current = true;
        dispatchContextMenuAt(button, right, bottom);
        openingFromButton.current = false;
    }

    const title = <>
        {onToggle && <RightOutlined className={styles.chevron} aria-hidden rotate={expanded ? 90 : 0} />}
        <span className={styles.name}>{name}</span>
    </>;
    const summary = onToggle ? <button type="button" ref={toggleRef} className={styles.toggle} aria-label={name}
        aria-expanded={expanded} aria-controls={id} aria-describedby={status ? id + '-status' : undefined} onClick={onToggle}>
        {title}
    </button> : <div className={styles.title}>{title}</div>;

    return <li onKeyDownCapture={event => {
        if (open && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            more.current?.focus({ preventScroll: true });
        }
    }}><ContextMenu items={menuItems} disabled={!hasMenu || disabled} autoFocus
        placement={alignRight ? 'bottomRight' : 'bottomLeft'} open={open} onOpenChange={setOpen}>
        <section {...dataAttributes} className={styles.card} aria-label={name} tabIndex={hasMenu ? -1 : undefined}
            onContextMenu={() => setAlignRight(openingFromButton.current)}
            onFocus={event => {
                // When Dropdown returns focus to the card, use its keyboard control.
                if (open && event.target === event.currentTarget) more.current?.focus({ preventScroll: true });
            }}
            onKeyDown={event => {
                if (!hasMenu || disabled || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
                if (keepsNativeMenu(event.target)) return;
                event.preventDefault();
                event.stopPropagation();
                more.current?.focus();
                openAtButton();
            }}>
            <div className={styles.header}>
                {hint ? <Tooltip title={hint} trigger={['hover', 'focus']}>{summary}</Tooltip> : summary}
                {(status || actions || hasMenu) && <div className={styles.trailing}>
                    {status && <span id={id + '-status'} className={styles.status}>{status}</span>}
                    {actions && <div className={styles.actions}>{actions}</div>}
                    {hasMenu && <IconButton ref={more} label={menuBusyLabel || 'More actions'} tooltip icon={<MoreOutlined />}
                        aria-haspopup="menu" aria-expanded={open && !disabled} disabled={disabled} loading={!!menuBusyLabel}
                        onClick={event => {
                            event.stopPropagation();
                            if (open) setOpen(false); else openAtButton();
                        }} />}
                </div>}
            </div>
            {metadata && <div className={styles.metadata}>{metadata}</div>}
            {onToggle && <div id={id} className={styles.detail} hidden={!expanded} onContextMenu={event => {
                if (keepsNativeMenu(event.target)) event.stopPropagation();
            }}>{(expanded || keepMounted) && children}</div>}
        </section>
    </ContextMenu></li>;
}

// Editing and copying text keep the browser's menu inside an expanded card.
function keepsNativeMenu(target: EventTarget | null) {
    return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href], code');
}
