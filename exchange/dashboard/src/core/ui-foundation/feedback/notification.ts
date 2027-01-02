import { notification as antdNotification } from 'antd';

type NotificationOptions = Omit<Parameters<typeof antdNotification.open>[0], 'duration' | 'pauseOnHover' | 'closable'>;

export const notificationDuration = (type?: string) => type === 'warning' || type === 'error' ? 0 : 10;

const show = (method: 'open' | 'success' | 'warning' | 'error') => (options: NotificationOptions) => {
    const type = method === 'open' ? options.type : method;
    antdNotification[method]({ ...options, duration: notificationDuration(type), pauseOnHover: false, closable: true });
};

export const notification = {
    open: show('open'),
    success: show('success'),
    warning: show('warning'),
    error: show('error'),
    destroy: antdNotification.destroy,
};
