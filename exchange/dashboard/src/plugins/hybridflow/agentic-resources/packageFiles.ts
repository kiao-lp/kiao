export const manifest = 'apm.yml';
export const agentMetadata = 'agent.json';

const templates = {
    skill: { name: 'Skill', path: (slug: string) => `.apm/skills/${slug}/SKILL.md` },
    instructions: { name: 'Instructions', path: (slug: string) => `.apm/instructions/${slug}.instructions.md` },
    prompt: { name: 'Prompt', path: (slug: string) => `.apm/prompts/${slug}.prompt.md` },
};

export type NewResourceType = keyof typeof templates | 'file';
export const newResourceOptions = [
    ...Object.entries(templates).map(([value, template]) => ({ value, label: template.name })),
    { value: 'file', label: 'File' },
];

export function newResource(type: NewResourceType, input: string) {
    if (type === 'file') return { path: input.trim(), content: '' };
    const slug = input.trim();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    const frontMatter = type === 'skill' ? `name: ${slug}\n` : '';
    return {
        path: templates[type].path(slug),
        content: `---\n${frontMatter}description: Describe when to use ${slug}.\n---\n`,
    };
}
