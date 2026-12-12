/** `docs/Design.md` -> `docs/Design.assets/`. `.src.md` has no target. */
export interface DiagramAssetTarget {
    source: string;
    /** Folder name used in image links. */
    assetFolder: string;
    /** Same folder as a store path. */
    assetFolderPath: string;
}

export const diagramAssetTarget = (source: string): DiagramAssetTarget | null => {
    const lower = source.toLowerCase();
    if (!lower.endsWith('.md') || lower.endsWith('.src.md')) return null;

    const stem = source.slice(0, -'.md'.length);
    const base = stem.slice(stem.lastIndexOf('/') + 1);
    if (!base) return null;

    return {
        source,
        assetFolder: `${base}.assets`,
        assetFolderPath: `${stem}.assets`,
    };
};
