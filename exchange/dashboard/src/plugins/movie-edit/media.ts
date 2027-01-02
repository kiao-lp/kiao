import { audioExtensions } from '@kiao-dashboard-kit/media-files';

/**
 * What this plugin opens.
 * A video is stepped through image by image; a recording is only played — it has no images to step.
 */
export const videoExtensions = ['.mp4', '.webm', '.mov', '.mkv'];

export const supportedExtensions = [...videoExtensions, ...audioExtensions];

const endsWithOneOf = (path: string, extensions: string[]): boolean => {
    const lower = path.toLowerCase();
    return extensions.some(ext => lower.endsWith(ext));
};

export const isMediaPath = (path: string): boolean => endsWithOneOf(path, supportedExtensions);
