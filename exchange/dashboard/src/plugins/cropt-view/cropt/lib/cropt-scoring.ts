import type { Criterion, Option, RequirementLevels } from './cropt-model';
import { assessmentLevel } from './cropt-model';
import { ASSESSMENT_INFO, REQUIREMENT_INFO, MAX_ASSESSMENT_SCORE, MAX_CELL_SCORE } from './cropt-constants';

export function computeScoreGap(weight: number, assessmentScore: number): number {
    return weight * (MAX_ASSESSMENT_SCORE - assessmentScore);
}

export function cellBackground(cellScore: number): string {
    const alpha = (cellScore / MAX_CELL_SCORE) * 0.4;
    return `rgba(220, 80, 80, ${alpha.toFixed(3)})`;
}

export function computeOptionScore(
    option: Option,
    criteria: Criterion[],
    requirementLevels: RequirementLevels,
): number {
    let score = 0;
    for (const criterion of criteria) {
        const weight = REQUIREMENT_INFO[requirementLevels[criterion.id] ?? 'could'].weight;
        const level = assessmentLevel(option.assessments[criterion.id]);
        const assessmentScore = level ? ASSESSMENT_INFO[level].score : 0;
        score += weight * assessmentScore;
    }
    return score;
}
