import type { AgenticResourceDto } from './types';

export const manifest = 'apm.yml';
export const agentMetadata = 'agent.json';

const groups = ['Package configuration', 'Skills', 'Instructions', 'Agents', 'Prompts', 'Commands', 'Hooks', 'Other files'] as const;
type Group = typeof groups[number];

function groupOf(path: string): Group {
    if ([manifest, agentMetadata, 'apm.lock.yaml', 'kiao.lock.json', 'plugin.json', '.claude-plugin/plugin.json', '.mcp.json'].includes(path)) {
        return 'Package configuration';
    }
    const local = path.replace(/^\.apm\//, '');
    const folder = local.split('/')[0];
    if (path === 'SKILL.md' || folder === 'skills') return 'Skills';
    if (folder === 'instructions' || path.endsWith('.instructions.md')) return 'Instructions';
    if (folder === 'agents' || path.endsWith('.agent.md')) return 'Agents';
    if (folder === 'prompts' || path.endsWith('.prompt.md')) return 'Prompts';
    if (folder === 'commands') return 'Commands';
    if (folder === 'hooks') return 'Hooks';
    return 'Other files';
}

export function fileOptions(files: string[]) {
    const byGroup = new Map<Group, { value: string; label: string }[]>();
    for (const path of files) {
        const group = groupOf(path);
        const option = { value: path, label: path };
        const options = byGroup.get(group);
        if (options) options.push(option);
        else byGroup.set(group, [option]);
    }
    return groups.flatMap(label => {
        const options = byGroup.get(label);
        return options ? [{ label, options }] : [];
    });
}

export function defaultFile(resource: AgenticResourceDto) {
    const { files } = resource;
    if (resource.kind === 'skill') {
        const skill = files.find(path => path === 'SKILL.md')
            ?? files.find(path => groupOf(path) === 'Skills' && path.endsWith('/SKILL.md'));
        if (skill) return skill;
    }
    return files.includes(manifest) ? manifest : files[0];
}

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
