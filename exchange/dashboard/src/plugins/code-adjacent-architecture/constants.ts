// Toolbar placement and selection are saved under this key independently of the plugin ID.
export const ARCHITECTURE_TAB_ID = 'decisions';
export const SOURCES_PANEL_ID = 'architecture-sources';

export const registers = [
    { key: 'decisions', label: 'Decisions', column: 'Decision', example: 'architecture/decisions' },
    { key: 'constraints', label: 'Constraints', column: 'Constraint', example: 'architecture/constraints.md' },
    { key: 'principles', label: 'Principles', column: 'Principle', example: 'architecture/principles.md' },
] as const;

export type Register = typeof registers[number];
export const evaluationTab = { key: 'evaluations', label: 'Evaluations', column: 'Evaluation', example: 'dist/architecture/report.json' } as const;
export const sourceTabs = [...registers, evaluationTab];
export type Kind = typeof sourceTabs[number]['key'];

export const sourcesPath = (kind: Kind) => `kiao-user-config/${kind}.json`;

export const documentation = [{ label: 'Find architecture records', page: 'dcms/files.md#architecture' }];
