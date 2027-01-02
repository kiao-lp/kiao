import type { ReactNode } from 'react';
import { theme } from 'antd';
import { Tooltip } from '../ui-foundation/feedback/Tooltip';
import styles from './HarnessProfiles.module.css';

export function ProfileControl({ label, help, required, children }: {
    label: string;
    help?: ReactNode;
    required?: boolean;
    children: ReactNode;
}) {
    const { token } = theme.useToken();
    return <Tooltip trigger={['hover', 'focus']} title={<>
        <strong>{label}</strong>{help && <>: {help}</>}
        {required && <> <span aria-hidden="true" style={{ color: token.colorError }}>*</span></>}
    </>}>
        <span className={styles.control}>{children}</span>
    </Tooltip>;
}
