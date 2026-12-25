import type { AssessmentLevel, RequirementLevel } from './cropt-model';

export const ASSESSMENT_INFO: Record<AssessmentLevel, { label: string; emoji: string; score: number }> = {
    'ootb':          { label: 'Out of the Box',    emoji: '\u2705', score: 3 },
    'configuration': { label: 'Configuration',     emoji: '\uD83D\uDD27', score: 2 },
    'customization': { label: 'Customization',     emoji: '\uD83D\uDD28', score: 1 },
    'not-supported': { label: 'Not Supported',     emoji: '\u274C', score: 0 },
};

export const REQUIREMENT_INFO: Record<RequirementLevel, { label: string; short: string; weight: number }> = {
    'must':   { label: 'Must',   short: 'M', weight: 8 },
    'should': { label: 'Should', short: 'S', weight: 4 },
    'could':  { label: 'Could',  short: 'C', weight: 2 },
    'wont':   { label: "Won't",  short: 'W', weight: 0 },
};

export const REQUIREMENT_LEVELS: RequirementLevel[] = ['must', 'should', 'could', 'wont'];

export const MAX_ASSESSMENT_SCORE = 3;
export const MAX_CELL_SCORE = REQUIREMENT_INFO['must'].weight * MAX_ASSESSMENT_SCORE;
