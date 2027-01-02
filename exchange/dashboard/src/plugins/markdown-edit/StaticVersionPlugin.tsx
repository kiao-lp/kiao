import { type FC, type ReactNode, useCallback } from 'react';
import { FileImageOutlined } from '@ant-design/icons';
import { nanoid } from 'nanoid';
import { extractName, useTheme, useWorkerClient, useRefreshFileList, useContextMenuItems, generateStaticMarkdown, type StaticMarkdownResult, message } from '@kiao-dashboard-core';
import { staticVersionTarget, type StaticVersionTarget } from './staticVersion';

/** Where the entry sits: with the server's file actions, since that is what it is. */
const MENU_GROUP = '6-actions';

/**
 * One line saying what was written and what, if anything, was lost.
 *
 * A failed diagram is not a failed generation — its source stays in the output — but it is not a
 * silent success either: a document that quietly drops a picture is worse than one that says so,
 * because nobody re-reads a file they were told was fine.
 */
export const summarizeGeneration = (name: string, result: StaticMarkdownResult): {
    type: 'success' | 'warning';
    text: string;
} => {
    const drawn = result.assets.length;
    const total = drawn + result.failures.length;

    if (result.failures.length > 0) {
        const [first] = result.failures;
        return {
            type: 'warning',
            text: `${name}: ${drawn} of ${total} diagrams drawn — ${first.language} #${first.position} failed (${first.message})`,
        };
    }
    return {
        type: 'success',
        text: `${name}: ${total === 0 ? 'no diagrams' : `${total} diagram${total > 1 ? 's' : ''}`}`,
    };
};

/** Use the preview renderers and current theme for “Generate static version”. */
export const StaticVersionPlugin: FC<{ children?: ReactNode }> = ({ children }) => {
    const client = useWorkerClient();
    const { theme } = useTheme();
    const refreshFileList = useRefreshFileList();

    const generate = useCallback(async (target: StaticVersionTarget) => {
        const name = extractName(target.output);
        const key = nanoid();
        message.open({ key, type: 'loading', content: `Generating ${name}…` });

        try {
            const source = await client.getFileText(target.source);
            const result = await generateStaticMarkdown(source, {
                assetFolder: target.assetFolder, theme,
                onProgress: (done, total) => message.open({
                    key,
                    type: 'loading',
                    content: `Generating ${name}… diagram ${done} of ${total}`,
                }),
            });

            if (result.assets.length > 0) {
                await client.createFolder(target.assetFolderPath);
                // One at a time: the pictures of a long document are megabytes together, and a
                // burst of parallel uploads buys nothing against a file store on the same machine.
                for (const asset of result.assets) {
                    await client.update(
                        `${target.assetFolderPath}/${asset.name}`,
                        new Blob([asset.svg], { type: 'image/svg+xml' }),
                    );
                }
            }
            // The markdown last, so it is never on disk pointing at pictures that are not.
            await client.update(target.output, result.markdown);
            refreshFileList();

            const { type, text } = summarizeGeneration(name, result);
            message.open({ key, type, content: text });
        } catch (error) {
            message.open({
                key,
                type: 'error',
                content: `Generating ${name} failed: ${error instanceof Error ? error.message : String(error)}`,
            });
        }
    }, [client, refreshFileList, theme]);

    useContextMenuItems('markdown-static-version', [
        {
            id: 'generate-static-version',
            label: 'Generate static version',
            icon: <FileImageOutlined />,
            group: MENU_GROUP,
            order: 5,
            // One file at a time: a generation names one output, and a multi-selection names none.
            enabledWhen: (ctx) => !ctx.isEmptyArea
                && ctx.paths.length === 1
                && !!ctx.pointedFile
                && !ctx.pointedFile.isDirectory
                && staticVersionTarget(ctx.pointedFile.path) !== null,
            execute: (ctx) => {
                const target = ctx.pointedFile && staticVersionTarget(ctx.pointedFile.path);
                if (target) void generate(target);
            },
        },
    ], [generate]);

    return <>{children}</>;
};
