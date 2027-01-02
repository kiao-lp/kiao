import type { FileSource } from '../files/service/workerClient';

/** Drops traversal above the DCMS root. */
const flatten = (path: string): string => {
    const segments: string[] = [];
    for (const segment of path.split('/')) {
        if (segment === '' || segment === '.') continue;
        if (segment === '..') segments.pop();
        else segments.push(segment);
    }
    return segments.join('/');
};

/** Return a file API path. DCMS links resolve from the DCMS root and relative image
 * destinations resolve from `documentFolder`. */
export const storePathOfImage = (src: string, documentFolder: string): string =>
    src.startsWith('/') ? flatten(src) : flatten(`${documentFolder}/${src}`);

type ImageSource = Pick<FileSource, 'getDownloadUrl'>;

export const resolveMarkdownImage = (src: string, folder: string, worker: ImageSource, source?: ImageSource) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(src)) return src;
    const client = src.startsWith('/') ? worker : source ?? worker;
    return client.getDownloadUrl(storePathOfImage(decodeURIComponent(src), folder));
};
