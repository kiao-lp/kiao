/** The same name-derived base used for new boards in hybridflow-store. */
export const boardSlugOf = (name: string): string => {
    // Go's lowercase mapping for İ is the single character i.
    const slug = name.replaceAll('İ', 'i').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug.slice(0, 60).replace(/-+$/, '') || 'board';
};

export const validBoardSlug = (slug: string): boolean =>
    slug.length <= 63 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
