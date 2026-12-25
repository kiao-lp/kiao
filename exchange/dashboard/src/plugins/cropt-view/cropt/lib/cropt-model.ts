export const CROPT_EXTENSION = '.cropt.json';

/** How much work an option needs to meet a criterion. */
export type AssessmentLevel = 'ootb' | 'configuration' | 'customization' | 'not-supported';
export type RequirementLevel = 'must' | 'should' | 'could' | 'wont';

export interface Criterion {
    id: string;
    label: string;
    description?: string;
}

/** Object entries can explain the level with a Markdown comment. */
export type CriterionAssessment = AssessmentLevel | { level: AssessmentLevel; comment?: string };

export function assessmentLevel(entry: CriterionAssessment | undefined): AssessmentLevel | undefined {
    if (entry == null) return undefined;
    return typeof entry === 'string' ? entry : entry.level;
}

export function assessmentComment(entry: CriterionAssessment | undefined): string | undefined {
    if (entry == null || typeof entry === 'string') return undefined;
    return entry.comment;
}

export interface Option {
    id: string;
    label: string;
    assessments: Record<string, CriterionAssessment>;
}

export type RequirementLevels = Partial<Record<string, RequirementLevel>>;

/** The document's initial requirement levels. */
export interface RequirementProfile {
    label: string;
    description?: string;
    /** Criterion IDs to MoSCoW levels; omitted IDs default to 'could'. */
    levels: RequirementLevels;
}

export interface CriteriaOptionsData {
    criteria: Criterion[];
    options: Option[];
    requirements?: RequirementProfile;
}
