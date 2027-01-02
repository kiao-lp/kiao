import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Tooltip as AntTooltip } from 'antd';
import type { GetRef, TooltipProps } from 'antd';
import './Tooltip.css';

/**
 * shiftX/shiftY=true fully shift the
 * popup into view after flipping; popups wider than the viewport still overflow.
 * Ant Design forwards these engine options but omits them from its types.
 */
const KEEP_IN_VIEWPORT = {
    adjustX: 1,
    adjustY: 1,
    shiftX: true,
    shiftY: true,
} as TooltipProps['autoAdjustOverflow'];

/** Pointer stillness required before opening, in seconds (mouseEnterDelay units). */
export const TOOLTIP_STILL_SECONDS = 0.6;

export interface AppTooltipProps extends TooltipProps {
    /** Shown as plain text; title takes precedence when both are supplied. */
    markdown?: string;
    /** Let the pointer move into rich content after the stillness delay. */
    interactive?: boolean;
}

type TooltipHandle = GetRef<typeof AntTooltip>;

/**
 * Unlike Ant Design's entry delay, movement restarts this countdown until opening.
 * Controlled open, non-hover triggers, and mouseEnterDelay=0 bypass stillness.
 * onOpenChange reports effective openings and closings after the delay.
 *
 * Wrap native disabled elements in a span: they emit no mouse events.
 * Forward the ref so an enclosing Dropdown can find its alignment anchor.
 */
export const Tooltip = React.forwardRef<TooltipHandle, AppTooltipProps>((props, ref: React.Ref<TooltipHandle>) => {
    const {
        autoAdjustOverflow = KEEP_IN_VIEWPORT,
        mouseEnterDelay = TOOLTIP_STILL_SECONDS,
        markdown,
        interactive = false,
        title,
        open,
        onOpenChange,
        trigger,
        children,
        ...rest
    } = props;

    const resolvedTitle = title ?? markdown;

    const hoverTriggered = trigger === undefined
        || (Array.isArray(trigger) ? trigger.includes('hover') : trigger === 'hover');
    const stillness = open === undefined && hoverTriggered && (mouseEnterDelay ?? 0) > 0;

    const [stillOpen, setStillOpen] = useState(props.defaultOpen ?? false);
    const [pending, setPending] = useState(false);
    const innerRef = useRef<TooltipHandle | null>(null);
    const setRefs = useCallback((instance: TooltipHandle | null) => {
        innerRef.current = instance;
        if (typeof ref === 'function') {
            const cleanup = ref(instance);
            if (typeof cleanup === 'function') return () => {
                innerRef.current = null;
                cleanup();
            };
        } else if (ref) ref.current = instance;
    }, [ref]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Detach synchronously on leave/open: before effect cleanup, another mousemove could
    // re-arm the timer after the pointer has left, opening a tooltip with no way to close it.
    const restartRef = useRef<(() => void) | null>(null);
    const delayRef = useRef((mouseEnterDelay ?? 0) * 1000);
    delayRef.current = (mouseEnterDelay ?? 0) * 1000;
    const openChangeRef = useRef(onOpenChange);
    openChangeRef.current = onOpenChange;

    const clearTimer = useCallback(() => {
        if (timer.current !== null) {
            clearTimeout(timer.current);
            timer.current = null;
        }
    }, []);

    const detachRestart = useCallback(() => {
        if (restartRef.current !== null) {
            document.removeEventListener('mousemove', restartRef.current);
            restartRef.current = null;
        }
    }, []);

    const arm = useCallback(() => {
        clearTimer();
        timer.current = setTimeout(() => {
            timer.current = null;
            detachRestart();
            setPending(false);
            setStillOpen(true);
            openChangeRef.current?.(true);
        }, delayRef.current);
    }, [clearTimer, detachRestart]);

    useEffect(() => {
        if (!stillness || !pending) return;
        const restart = () => arm();
        restartRef.current = restart;
        document.addEventListener('mousemove', restart);
        return () => {
            document.removeEventListener('mousemove', restart);
            if (restartRef.current === restart) restartRef.current = null;
        };
    }, [stillness, pending, arm]);

    useEffect(() => clearTimer, [clearTimer]);

    useEffect(() => {
        if (stillness) return;
        clearTimer();
        setPending(false);
        setStillOpen(false);
    }, [stillness, clearTimer]);

    const cancel = useCallback(() => {
        clearTimer();
        detachRestart();
        setPending(false);
        setStillOpen(was => {
            if (was) openChangeRef.current?.(false);
            return false;
        });
    }, [clearTimer, detachRestart]);

    const handleOpenChange = useCallback((next: boolean) => {
        if (next) {
            setPending(true);
            arm();
        } else {
            cancel();
        }
    }, [arm, cancel]);

    // Listen natively while closed/pending. Capture blur from controls inside a hover anchor.
    // Cancellation must be idempotent: an open tooltip also reports through onOpenChange.
    useEffect(() => {
        if (!stillness) return;
        const element = innerRef.current?.nativeElement;
        if (!element) return;
        const cancelOnLeave = () => {
            // Once visible, Ant Design keeps the popup open while the pointer crosses into it.
            if (!interactive || !stillOpen) cancel();
        };
        const root = element.getRootNode();
        const watchShadowEntry = root instanceof ShadowRoot && Boolean(resolvedTitle || resolvedTitle === 0 || rest.overlay);
        // Native entry covers moves into a shadow-root anchor from outside the portal.
        const enterFromOutside = ({ relatedTarget }: MouseEvent) => {
            if (relatedTarget instanceof Node && relatedTarget.getRootNode() !== root) {
                handleOpenChange(true);
            }
        };
        if (watchShadowEntry) element.addEventListener('mouseenter', enterFromOutside);
        element.addEventListener('mouseleave', cancelOnLeave);
        element.addEventListener('blur', cancel, true);
        return () => {
            if (watchShadowEntry) element.removeEventListener('mouseenter', enterFromOutside);
            element.removeEventListener('mouseleave', cancelOnLeave);
            element.removeEventListener('blur', cancel, true);
        };
    });

    if (!stillness) {
        return (
            <AntTooltip
                ref={setRefs}
                autoAdjustOverflow={autoAdjustOverflow}
                mouseEnterDelay={mouseEnterDelay}
                title={resolvedTitle}
                open={open}
                onOpenChange={onOpenChange}
                trigger={trigger}
                {...rest}
            >
                {children}
            </AntTooltip>
        );
    }

    // Focus can leave before Ant Design has aligned its anchor or opened the popup.
    const anchor = React.isValidElement<React.DOMAttributes<HTMLElement>>(children) && children.type !== React.Fragment
        ? React.cloneElement(children, {
            onBlurCapture: event => {
                cancel();
                children.props.onBlurCapture?.(event);
            },
        })
        : children;
    return (
        <AntTooltip
            ref={setRefs}
            autoAdjustOverflow={autoAdjustOverflow}
            mouseEnterDelay={0}
            title={resolvedTitle}
            open={stillOpen}
            onOpenChange={handleOpenChange}
            trigger={trigger}
            {...rest}
        >
            {anchor}
        </AntTooltip>
    );
});

Tooltip.displayName = 'Tooltip';
