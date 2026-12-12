import React, { useEffect } from 'react';
import { useCentralStack } from '../dashboard-ui/documents/CentralStack-ctx';
import { lazyComponent } from '../ui-foundation/react/lazyComponent';
import { useGitDiffOptional } from './GitDiff-ctx';

export const GIT_DIFF_PANEL_ID = 'git-diff';

const GitDiffBody = lazyComponent(() => import('./GitDiffView').then(m => ({ default: m.GitDiffBody })));

/**
 * Opens the diff in the Document tab's stack when Git selects a target. The target and
 * working-tree draft live in GitDiff-ctx above the layout. The floating cross clears both.
 */
export const GitDiffStackPanel: React.FC = () => {
    const gitDiff = useGitDiffOptional();
    const { push, close } = useCentralStack();

    const diffTarget = gitDiff?.diffTarget ?? null;
    const closeDiff = gitDiff?.closeDiff;

    useEffect(() => {
        if (!diffTarget || !closeDiff) {
            close(GIT_DIFF_PANEL_ID);
            return;
        }
        push({
            id: GIT_DIFF_PANEL_ID,
            // No title: the diff's own header row — path, hunk navigator, actions — is the header.
            label: `Diff of ${diffTarget.path}`,
            closeLabel: 'Close',
            onClose: () => closeDiff(),
            content: <GitDiffBody />,
            documentation: [{ label: 'Track changes with Git', page: 'dcms/files.md#git' }],
        });
        // The content reads the target live, so only the target is watched: a keystroke in the
        // working-tree pane must not re-push the panel it is typed in. `push`, `close` and
        // `closeDiff` are stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [diffTarget]);

    return null;
};
