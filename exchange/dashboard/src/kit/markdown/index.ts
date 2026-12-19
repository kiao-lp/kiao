export * from './frontMatter';
export * from './sections';
export * from './strayHeadingGuard';

export const markdownExtensions = ['.md', '.markdown'];

export function markdownTitle(path: string): string | undefined {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const lower = name.toLowerCase();
    const extension = markdownExtensions.find(suffix => lower.endsWith(suffix));
    return extension && name.slice(0, -extension.length);
}
