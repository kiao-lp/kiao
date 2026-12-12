/** Relative luminance of an opaque computed sRGB colour. */
const luminance = (color: string): number => {
    const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3)
        .map(value => Number(value) / 255)
        .map(channel => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

export const contrast = (one: string, other: string): number => {
    const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
};
