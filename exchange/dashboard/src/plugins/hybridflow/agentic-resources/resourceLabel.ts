import type { SkillIdentity } from './types';

export function resourceLabel(resource: { name: string } & SkillIdentity, fallback = resource.name): string {
    return resource.displayName ?? resource.skillName ?? fallback;
}
