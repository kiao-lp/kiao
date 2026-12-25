import React from 'react';
import { Button, Space } from 'antd';
import { nextReleaseVersion, releaseBumps, type ReleaseBump } from '../release';

/** Publishes the next version; each button names only the version it produces. */
export const PublishButtons: React.FC<{
    version?: string;
    disabled: boolean;
    checking?: boolean;
    publishing?: ReleaseBump | null;
    onPublish: (bump: ReleaseBump) => void;
}> = ({ version, disabled, checking, publishing, onPublish }) => version ? (
    <Space size={4} wrap>
        {releaseBumps.map(bump => (
            <Button key={bump} size="small" type={bump === 'patch' ? 'primary' : 'default'}
                disabled={disabled} loading={publishing === bump || (bump === 'patch' && checking)}
                aria-busy={checking || publishing === bump} aria-description={checking ? 'Checking for publishable changes' : undefined}
                onClick={() => onPublish(bump)}>
                {`Publish v${nextReleaseVersion(version, bump)}`}
            </Button>
        ))}
    </Space>
) : <Button size="small" disabled>Publish</Button>;
