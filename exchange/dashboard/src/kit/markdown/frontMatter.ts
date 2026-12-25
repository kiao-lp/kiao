const frontMatter = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m;

export function markdownFrontMatter(source: string) {
    const match = frontMatter.exec(source);
    if (match?.index !== 0) return null;
    const [raw, opening, yaml, closing] = match;
    return { raw, opening, yaml, closing };
}
