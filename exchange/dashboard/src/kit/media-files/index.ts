/** Audio formats offered by Dashboard's media controls. Decoding depends on the browser. */
export const audioExtensions = ['.mp3', '.m4a', '.wav', '.ogg'] as const;

export const isAudioPath = (path: string): boolean => {
    const lower = path.toLowerCase();
    return audioExtensions.some(extension => lower.endsWith(extension));
};
