import { message as antdMessage } from 'antd';
import styles from './message.module.css';

type MessageOptions = Parameters<typeof antdMessage.open>[0];
type MessageContent = Parameters<typeof antdMessage.error>[0];

const open = (options: MessageOptions) => {
    if (options.type === 'loading' || options.type === 'success') return antdMessage.open(options);

    const close = antdMessage.open({
        ...options,
        duration: 0,
        content: <span className={styles.content}>
            <span>{options.content}</span>
            <button type="button" className={styles.close} aria-label="Close message" onClick={() => close()}>
                <span aria-hidden="true">×</span>
            </button>
        </span>,
    });
    return close;
};

const alert = (type: 'error' | 'warning' | 'info', value: MessageContent) => {
    const options = value && typeof value === 'object' && 'content' in value ? value : { content: value };
    return open({ ...options, type });
};

/** Dashboard alerts stay visible until dismissed. Keyed progress can still update in place. */
export const message = {
    open,
    error: (value: MessageContent) => alert('error', value),
    warning: (value: MessageContent) => alert('warning', value),
    info: (value: MessageContent) => alert('info', value),
    success: (...args: Parameters<typeof antdMessage.success>) => antdMessage.success(...args),
    loading: (...args: Parameters<typeof antdMessage.loading>) => antdMessage.loading(...args),
};
