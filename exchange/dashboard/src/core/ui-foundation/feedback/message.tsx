import { message as antdMessage } from 'antd';
import { useEffect } from 'react';
import { notificationDuration } from './notification';
import styles from './message.module.css';

type MessageOptions = Parameters<typeof antdMessage.open>[0];
type ShowMessage = typeof antdMessage.success;

function MessageExpiry({ seconds, dismiss }: { seconds: number; dismiss: () => void }) {
    useEffect(() => {
        const timer = window.setTimeout(dismiss, seconds * 1000);
        return () => window.clearTimeout(timer);
    }, [seconds, dismiss]);
    return null;
}

const open = (options: MessageOptions): ReturnType<ShowMessage> => {
    const seconds = notificationDuration(options.type);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    let closed = false;
    const dismiss = () => {
        if (closed) return;
        closed = true;
        close();
        resolve(true);
        options.onClose?.();
    };
    const withCloseButton = options.type !== 'loading' && options.type !== 'success';

    // Ant Design reuses the timer for a keyed message. Give each replacement its own lifetime.
    const close = antdMessage.open({
        ...options,
        duration: 0,
        content: <>
            {seconds > 0 && <MessageExpiry seconds={seconds} dismiss={dismiss} />}
            {withCloseButton ? <span className={styles.content}>
                <span>{options.content}</span>
                <button type="button" className={styles.close} aria-label="Close message" onClick={dismiss}>
                    <span aria-hidden="true">×</span>
                </button>
            </span> : options.content}
        </>,
    });
    return Object.assign(dismiss, { then: promise.then.bind(promise) });
};

const show = (type: NonNullable<MessageOptions['type']>): ShowMessage =>
    (value, durationOrClose, onClose) => {
        const options = value && typeof value === 'object' && 'content' in value ? value : { content: value };
        const closeHandler = typeof durationOrClose === 'function' ? durationOrClose : onClose;
        return open({ onClose: closeHandler, ...options, type });
    };

export const message = {
    open,
    error: show('error'),
    warning: show('warning'),
    info: show('info'),
    success: show('success'),
    loading: show('loading'),
};
