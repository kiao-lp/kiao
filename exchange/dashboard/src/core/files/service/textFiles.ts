export const SOURCE_FILE_EXTENSIONS = [
    '.mdx', '.json',
    '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env', '.properties',
    '.xml', '.html', '.htm', '.svg', '.adoc', '.rst', '.tex', '.sql',
    '.go', '.sh', '.bash', '.ash', '.dash', '.ksh', '.zsh', '.ps1', '.psm1', '.psd1',
    '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
    '.java', '.rs', '.py', '.kt', '.kts', '.c', '.h', '.cc', '.cpp', '.hpp',
    '.cs', '.css', '.scss', '.sass', '.less', '.dart', '.swift', '.rb', '.php', '.lua', '.r',
    '.vue', '.svelte', '.graphql', '.gql', '.proto', '.diff', '.patch',
] as const;

const SOURCE_FILENAMES = new Set([
    'go.mod', 'go.sum', 'go.work', 'go.work.sum', '.gitignore', '.gitattributes',
    '.env', '.editorconfig', '.npmrc', '.dockerignore', 'dockerfile', 'containerfile', 'makefile',
]);
const SOURCE_EXTENSIONS = new Set<string>(SOURCE_FILE_EXTENSIONS);

const TEXT_EXTENSIONS = new Set([
    ...SOURCE_FILE_EXTENSIONS,
    '.md', '.markdown', '.txt', '.text', '.log', '.csv', '.tsv', '.jsonl', '.srt', '.vtt',
    '.cls', '.csh', '.tcsh', '.fish', '.bat', '.cmd',
]);
const TEXT_FILENAMES = new Set([...SOURCE_FILENAMES, '.kiao-files', 'readme', 'license', 'licence']);

const typeOfTextFile = (path: string, filenames: ReadonlySet<string>, extensions: ReadonlySet<string>) => {
    const name = path.toLowerCase().split('/').pop() ?? '';
    if (filenames.has(name)) return name;
    const dot = name.lastIndexOf('.');
    const suffix = name.slice(dot);
    return dot > 0 && extensions.has(suffix) ? suffix : undefined;
};

/** Source and configuration formats the generic code editor can open. */
export const sourceFileType = (path: string) => typeOfTextFile(path, SOURCE_FILENAMES, SOURCE_EXTENSIONS);

/** Text formats readable without converting a binary document. */
export const isReadableAsText = (path: string): boolean =>
    typeOfTextFile(path, TEXT_FILENAMES, TEXT_EXTENSIONS) !== undefined;
