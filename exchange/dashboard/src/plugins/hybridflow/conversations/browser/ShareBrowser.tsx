import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import { CloseOutlined, DesktopOutlined, PauseOutlined, CaretRightOutlined } from '@ant-design/icons';
import { IconButton } from '@kiao-dashboard-core';
import type { BrowserShare, Step } from './share';
import styles from './ShareBrowser.module.css';

interface Props {
    browser: BrowserShare;
    conversationId: string;
    running: boolean;
    isolated: boolean;
    resumable: boolean;
}

export function ShareBrowser({ browser, conversationId, running, isolated, resumable }: Props) {
    const trigger = useRef<HTMLButtonElement>(null);
    const state = useSyncExternalStore(browser.subscribe, browser.snapshot);
    const enabled = state.conversationId === conversationId;
    const reason = isolated ? 'Available in host conversations only.'
        : !state.available ? 'The Dashboard tool is unavailable. Check the connection and the worker bundle.'
        : resumable ? 'Choose whether to resume the chain when you send your next message. You can share the browser in a separate message.'
        : state.conversationId && !enabled ? 'Stop sharing in the other conversation first.'
        : running ? 'Turn sharing on before sending a message.' : '';
    useLayoutEffect(() => {
        if (!enabled) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && event.isTrusted) {
                event.preventDefault();
                event.stopPropagation();
                browser.stop();
            }
        };
        const onVisibility = () => { if (document.hidden) browser.stop(); };
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pagehide', browser.stop);
        window.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pagehide', browser.stop);
            window.removeEventListener('keydown', onKey, true);
            if (browser.snapshot().conversationId === conversationId) browser.stop();
        };
    }, [enabled, browser, conversationId]);

    const help = enabled ? 'Stop sharing this tab. Escape also stops sharing.'
        : reason || 'Let the agent see visible control labels for your next message. You approve each click and text replacement.';
    return <>
        <IconButton ref={trigger} label="Share browser" role="switch" aria-checked={enabled}
            tooltip={<><strong>Share browser</strong>: {help}</>} icon={<DesktopOutlined />}
            type={enabled ? 'primary' : 'text'} disabled={!enabled && !!reason}
            onClick={event => {
                if (!event.isTrusted) return;
                if (enabled) browser.stop(); else browser.arm(conversationId);
            }} />
        {enabled && createPortal(<Guide browser={browser} anchor={trigger.current} step={state.step}
            paused={!!state.paused} active={!!state.active} notice={state.notice} />, document.body)}
    </>;
}

function stepPrompt(step: Step) {
    const { action } = step.request.command;
    const name = step.target?.name;
    if (action === 'click') return `Click “${name}”`;
    if (action === 'type') return `Replace text in “${name}”`;
    if (action === 'waitForUser') return name ? `Your turn · ${name}` : 'Your turn';
    return name || 'Dashboard guide';
}

const clamp = (position: number, max: number) => Math.max(8, Math.min(max - 8, position));

function Guide({ browser, anchor, step, paused, active, notice }: {
    anchor: HTMLButtonElement | null;
    browser: BrowserShare; step?: Step; paused: boolean; active: boolean; notice?: string;
}) {
    const cursor = useRef<HTMLDivElement>(null);
    const card = useRef<HTMLDivElement>(null);
    const ring = useRef<HTMLDivElement>(null);
    const target = step?.target?.element;
    const [arrived, setArrived] = useState<Step>();
    const action = step?.request.command.action;
    const prompt = step ? stepPrompt(step) : active ? 'Sharing this tab' : 'Share with next message';
    const detail = paused ? 'Resume to continue. Pending steps expire after 45 seconds.'
        : step ? step.request.command.message : notice;

    useLayoutEffect(() => {
        const popup = card.current!;
        const position = () => {
            const box = target?.getBoundingClientRect();
            if (!box || !target?.isConnected || paused) {
                const pane = anchor?.closest('.chat-input-area')?.getBoundingClientRect();
                popup.style.left = clamp((pane?.right ?? innerWidth) - popup.offsetWidth - 8, innerWidth - popup.offsetWidth) + 'px';
                popup.style.top = clamp((pane?.top ?? innerHeight) - popup.offsetHeight - 8, innerHeight - popup.offsetHeight) + 'px';
                return;
            }
            const x = box.left + box.width / 2, y = box.top + box.height / 2;
            cursor.current!.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            Object.assign(ring.current!.style, {
                left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px',
            });
            const { offsetWidth: width, offsetHeight: height } = popup;
            const dialog = target.closest('[role="dialog"]')?.getBoundingClientRect();
            const below = box.bottom + 26;
            // Keep short dialogs, including their cancel buttons, fully visible.
            const top = dialog && dialog.bottom + 12 + height < innerHeight - 8 ? Math.max(dialog.bottom + 12, below)
                : dialog && dialog.top - height > 20 ? dialog.top - height - 12
                : below + height < innerHeight - 8 ? below : box.top - height - 12;
            let left = x - width / 2;
            if (top < 8) left = x < innerWidth / 2 ? x + 24 : x - width - 24;
            popup.style.left = clamp(left, innerWidth - width) + 'px';
            popup.style.top = clamp(top, innerHeight - height) + 'px';
        };
        position();
        const observer = new ResizeObserver(position);
        if (target) observer.observe(target);
        if (anchor?.parentElement) observer.observe(anchor.parentElement);
        observer.observe(popup);
        // Modal entrance transforms change viewport coordinates without resizing the field.
        const afterMotion = (event: Event) => {
            if (target && event.target instanceof Element && event.target.contains(target)) position();
        };
        document.addEventListener('animationend', afterMotion, true);
        document.addEventListener('transitionend', afterMotion, true);
        window.addEventListener('resize', position);
        document.addEventListener('scroll', position, true);
        return () => {
            observer.disconnect();
            document.removeEventListener('animationend', afterMotion, true);
            document.removeEventListener('transitionend', afterMotion, true);
            window.removeEventListener('resize', position);
            document.removeEventListener('scroll', position, true);
        };
    }, [anchor, target, step, paused]);

    useEffect(() => {
        if (!step || !target || paused) { setArrived(undefined); return; }
        // Also covers two consecutive steps at exactly the same position, with no transitionend.
        const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620;
        const timer = window.setTimeout(() => setArrived(step), delay);
        return () => window.clearTimeout(timer);
    }, [step, target, paused]);

    useEffect(() => {
        if (!step || !target || paused || !['click', 'type', 'waitForUser'].includes(step.request.command.action)) return;
        const userActed = (event: Event) => {
            if (event.isTrusted) browser.complete(step, true);
        };
        const type = step.target?.editable ? 'change' : 'click';
        target.addEventListener(type, userActed, true);
        return () => target.removeEventListener(type, userActed, true);
    }, [browser, step, target, paused]);

    const showTarget = !!target && !paused;
    const allow = action === 'click' ? 'Allow click' : action === 'type' ? 'Replace text'
        : action === 'waitForUser' ? 'I’m done' : 'Continue';
    return <div className={styles.layer} data-browser-private="">
        <div aria-hidden="true" className={styles.ring} ref={ring} hidden={!showTarget} />
        <div aria-hidden="true" className={styles.cursor} ref={cursor} data-visible={showTarget}>
            <svg width="25" height="29" viewBox="0 0 25 29" fill="currentColor">
                <path d="M2 2 L22 17 L13 18 L18 26 L13 28 L8 19 L2 25 Z" stroke="var(--bg)" strokeWidth="2" strokeLinejoin="round"/>
            </svg>
        </div>
        <div role="region" aria-label="Browser sharing" className={styles.card} ref={card}>
            <div className={styles.header}>
                <strong role="status">{paused ? 'Sharing paused' : prompt}</strong>
                {active && <IconButton label={paused ? 'Resume sharing' : 'Pause sharing'} tooltip
                    icon={paused ? <CaretRightOutlined /> : <PauseOutlined />} onClick={browser.pause} />}
                <IconButton label="Stop sharing" tooltip={<><strong>Stop sharing</strong>: Escape</>}
                    icon={<CloseOutlined />} onClick={browser.stop} />
            </div>
            <div aria-live="polite">{detail && <div className={styles.message}>{detail}</div>}</div>
            {step && !paused && <>
                {action === 'type' && <div className={styles.preview}>{step.request.command.text}</div>}
                <div className={styles.actions}>
                    <Button size="small" type="primary" disabled={!!target && arrived !== step} onClick={event => {
                        if (event.isTrusted) browser.complete(step);
                    }}>{allow}</Button>
                </div>
            </>}
        </div>
    </div>;
}
