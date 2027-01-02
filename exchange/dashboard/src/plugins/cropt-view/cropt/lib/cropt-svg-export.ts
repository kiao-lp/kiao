import type { Criterion, Option, RequirementLevel, RequirementLevels } from './cropt-model';
import { assessmentLevel, assessmentComment } from './cropt-model';
import { ASSESSMENT_INFO, REQUIREMENT_INFO } from './cropt-constants';
import { computeScoreGap, cellBackground, computeOptionScore } from './cropt-scoring';
import { markdownToHtml } from '@kiao-dashboard-kit/diagram-shared';

const MIN_CRITERION_W = 200;
const REQUIREMENT_W = 150;
const MIN_OPTION_W = 120;
const HEADER_H_BASE = 76;
const HEADER_LABEL_LINE_H = 16;
const ROW_H = 40;
const DESC_ROW_H = 50;
const LEGEND_H = 36;
const PAD = 12;
const CHAR_W = 8.4; // Approximate char width at 14px system-ui.
const DESC_CHAR_W = 7.2; // Approximate char width at 12px system-ui.
const DESC_LINE_H = 14;
const MAX_DESC_LINES = 2;
const TOOLTIP_W = 300;
const FONT = 'system-ui, -apple-system, sans-serif';
const BORDER = '#e0e0e0';
const HEADER_BG = '#f5f5f5';
const SCORE_CLR = '#1677ff';
const BAR_BG = '#e8e8e8';
const COMMENT_INDICATOR = 'rgba(0,120,215,0.6)';

const REQUIREMENT_TINT: Record<RequirementLevel, string> = {
    must: 'rgba(255,0,0,0.06)',
    should: 'rgba(255,140,0,0.06)',
    could: '#ffffff',
    wont: 'rgba(0,0,0,0.03)',
};

function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function wrapText(text: string, maxW: number, charW: number, maxLines: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (candidate.length * charW > maxW && current) {
            lines.push(current);
            if (lines.length >= maxLines) break;
            current = word;
        } else {
            current = candidate;
        }
    }

    if (lines.length < maxLines && current) {
        lines.push(current);
    } else if (lines.length === maxLines) {
        const last = lines[maxLines - 1];
        const maxChars = Math.floor(maxW / charW);
        if (current && current !== lines[maxLines - 1]) {
            const truncated = last.length > maxChars - 1 ? last.slice(0, maxChars - 1) + '\u2026' : last + '\u2026';
            lines[maxLines - 1] = truncated;
        } else if (last.length * charW > maxW) {
            lines[maxLines - 1] = last.slice(0, Math.floor(maxW / charW) - 1) + '\u2026';
        }
    }

    return lines;
}

export function generateCriteriaOptionsSvg(
    criteria: Criterion[],
    options: Option[],
    requirementLevels: RequirementLevels,
): string {
    const scoredOptions = options
        .map(option => ({ option, score: computeOptionScore(option, criteria, requirementLevels) }))
        .sort((a, b) => b.score - a.score);
    const maxScore = Math.max(1, scoredOptions[0]?.score ?? 1);

    const sortedCriteria = [...criteria].sort((a, b) =>
        REQUIREMENT_INFO[requirementLevels[b.id] ?? 'could'].weight - REQUIREMENT_INFO[requirementLevels[a.id] ?? 'could'].weight,
    );

    const criterionW = Math.max(MIN_CRITERION_W,
        ...criteria.map(criterion => criterion.label.length * CHAR_W + PAD * 2));
    const optionW = Math.max(MIN_OPTION_W,
        ...options.map(o => o.label.length * CHAR_W + PAD * 2));

    const optionLabelMaxW = optionW - PAD * 2;
    const wrappedOptionLabels = scoredOptions.map(({ option }) =>
        wrapText(option.label, optionLabelMaxW, CHAR_W, 2),
    );
    const maxOptionLabelLines = Math.max(1, ...wrappedOptionLabels.map(l => l.length));
    const HEADER_H = HEADER_H_BASE + (maxOptionLabelLines - 1) * HEADER_LABEL_LINE_H;
    // Score and bar are positioned from the header bottom.
    const HEADER_SCORE_Y = HEADER_H - 30;
    const HEADER_BAR_Y = HEADER_H - 22;

    const nOpts = scoredOptions.length;
    const W = criterionW + REQUIREMENT_W + nOpts * optionW;
    const descMaxW = criterionW - PAD * 2;
    const wrappedDescs = sortedCriteria.map(criterion =>
        criterion.description ? wrapText(criterion.description, descMaxW, DESC_CHAR_W, MAX_DESC_LINES) : [],
    );
    const rowHeights = sortedCriteria.map((criterion, i) => {
        if (!criterion.description) return ROW_H;
        const nLines = wrappedDescs[i].length;
        return Math.max(DESC_ROW_H, 36 + nLines * DESC_LINE_H + 6);
    });
    const bodyH = rowHeights.reduce((s, h) => s + h, 0);
    const H = HEADER_H + bodyH + LEGEND_H;

    const o: string[] = [];
    const p = (s: string) => o.push(s);
    const tooltips: { id: string; html: string; x: number; y: number }[] = [];

    p(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`);
    p(`<rect width="${W}" height="${H}" fill="#fff"/>`);

    let x = 0;

    p(`<rect x="${x}" y="0" width="${criterionW}" height="${HEADER_H}" fill="${HEADER_BG}" stroke="${BORDER}"/>`);
    p(`<text x="${x + PAD}" y="${HEADER_H / 2 + 5}" font-family="${FONT}" font-size="14" font-weight="600">Criteria</text>`);
    x += criterionW;

    p(`<rect x="${x}" y="0" width="${REQUIREMENT_W}" height="${HEADER_H}" fill="${HEADER_BG}" stroke="${BORDER}"/>`);
    p(`<text x="${x + PAD}" y="${HEADER_H / 2 + 5}" font-family="${FONT}" font-size="14" font-weight="600">Requirement</text>`);
    x += REQUIREMENT_W;

    for (let oi = 0; oi < scoredOptions.length; oi++) {
        const { option, score } = scoredOptions[oi];
        const cx = x + optionW / 2;
        p(`<rect x="${x}" y="0" width="${optionW}" height="${HEADER_H}" fill="${HEADER_BG}" stroke="${BORDER}"/>`);
        const labelLines = wrappedOptionLabels[oi];
        for (let li = 0; li < labelLines.length; li++) {
            p(`<text x="${cx}" y="${22 + li * HEADER_LABEL_LINE_H}" font-family="${FONT}" font-size="14" font-weight="600" text-anchor="middle">${esc(labelLines[li])}</text>`);
        }
        p(`<text x="${cx}" y="${HEADER_SCORE_Y}" font-family="${FONT}" font-size="18" font-weight="700" fill="${SCORE_CLR}" text-anchor="middle">${score}</text>`);
        const bx = x + PAD;
        const bw = optionW - PAD * 2;
        const fw = (score / maxScore) * bw;
        p(`<rect x="${bx}" y="${HEADER_BAR_Y}" width="${bw}" height="4" rx="2" fill="${BAR_BG}"/>`);
        if (fw > 0) p(`<rect x="${bx}" y="${HEADER_BAR_Y}" width="${fw.toFixed(1)}" height="4" rx="2" fill="${SCORE_CLR}"/>`);
        x += optionW;
    }

    let y = HEADER_H;
    for (let i = 0; i < sortedCriteria.length; i++) {
        const criterion = sortedCriteria[i];
        const rowHeight = rowHeights[i];
        const level = requirementLevels[criterion.id] ?? 'could';
        const requirementInfo = REQUIREMENT_INFO[level];
        const tint = REQUIREMENT_TINT[level];
        const isWont = level === 'wont';
        let x = 0;

        p(`<rect x="${x}" y="${y}" width="${criterionW}" height="${rowHeight}" fill="${tint}" stroke="${BORDER}"/>`);
        if (criterion.description) {
            const descLines = wrappedDescs[i];
            p(`<text x="${x + PAD}" y="${y + 20}" font-family="${FONT}" font-size="14" font-weight="500"${isWont ? ' opacity="0.5"' : ''}>${esc(criterion.label)}</text>`);
            for (let li = 0; li < descLines.length; li++) {
                p(`<text x="${x + PAD}" y="${y + 36 + li * DESC_LINE_H}" font-family="${FONT}" font-size="12" fill="#333">${esc(descLines[li])}</text>`);
            }
        } else {
            p(`<text x="${x + PAD}" y="${y + rowHeight / 2 + 5}" font-family="${FONT}" font-size="14" font-weight="500"${isWont ? ' opacity="0.5"' : ''}>${esc(criterion.label)}</text>`);
        }
        x += criterionW;

        p(`<rect x="${x}" y="${y}" width="${REQUIREMENT_W}" height="${rowHeight}" fill="${tint}" stroke="${BORDER}"/>`);
        p(`<text x="${x + PAD}" y="${y + rowHeight / 2 + 5}" font-family="${FONT}" font-size="13">${esc(requirementInfo.label)}</text>`);
        x += REQUIREMENT_W;

        for (const { option } of scoredOptions) {
            const entry = option.assessments[criterion.id];
            const assessment = assessmentLevel(entry);
            const comment = assessmentComment(entry);
            const info = assessment ? ASSESSMENT_INFO[assessment] : undefined;
            const scoreGap = computeScoreGap(requirementInfo.weight, info?.score ?? 0);
            const tipId = `${option.id}:${criterion.id}`;
            p(`<g${comment ? ` data-cropt-id="${esc(tipId)}"` : ''}>`);
            p(`<rect x="${x}" y="${y}" width="${optionW}" height="${rowHeight}" fill="${cellBackground(scoreGap)}" stroke="${BORDER}"/>`);
            p(`<text x="${x + optionW / 2}" y="${y + rowHeight / 2 + 6}" font-family="${FONT}" font-size="15" text-anchor="middle">${info ? info.emoji : '\u2014'}</text>`);
            if (comment) {
                p(`<polygon points="${x + optionW},${y} ${x + optionW - 8},${y} ${x + optionW},${y + 8}" fill="${COMMENT_INDICATOR}"/>`);
                tooltips.push({ id: tipId, html: markdownToHtml(comment), x: x + optionW, y });
            }
            p(`</g>`);
            x += optionW;
        }
        y += rowHeight;
    }

    let lx = PAD;
    const ly = y + LEGEND_H / 2 + 5;
    for (const [, { label, emoji }] of Object.entries(ASSESSMENT_INFO)) {
        p(`<text x="${lx}" y="${ly}" font-family="${FONT}" font-size="13" opacity="0.8">${emoji} ${esc(label)}</text>`);
        lx += label.length * 7.5 + 36;
    }

    // Tooltips use CSS :has() hover.
    if (tooltips.length > 0) {
        const css = [
            `.cropt-tip { display: none; pointer-events: none; }`,
            ...tooltips.map(t =>
                `svg:has([data-cropt-id="${t.id}"]:hover) [data-cropt-tip="${t.id}"] { display: block; }`
            ),
            `.cropt-tip-body { width: max-content; max-width: ${TOOLTIP_W - 20}px; padding: 8px 12px; background: #fff; border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); font-family: ${FONT}; font-size: 13px; line-height: 1.5; color: #333; white-space: normal; }`,
            `.cropt-tip-body p { margin: 0 0 6px 0; }`,
            `.cropt-tip-body p:last-child { margin-bottom: 0; }`,
            `.cropt-tip-body h1,.cropt-tip-body h2,.cropt-tip-body h3,.cropt-tip-body h4,.cropt-tip-body h5,.cropt-tip-body h6 { margin: 0 0 4px 0; font-size: 14px; font-weight: 600; }`,
            `.cropt-tip-body ul,.cropt-tip-body ol { margin: 0 0 6px 0; padding-left: 18px; }`,
            `.cropt-tip-body code { background: rgba(0,0,0,0.06); padding: 1px 4px; border-radius: 3px; font-family: 'JetBrains Mono','Fira Code',monospace; font-size: 12px; }`,
            `.cropt-tip-body a { color: ${SCORE_CLR}; text-decoration: none; }`,
        ];
        p(`<style>${css.join('\n')}</style>`);
        for (const t of tooltips) {
            const tx = t.x > W / 2 ? t.x - TOOLTIP_W : t.x;
            p(`<foreignObject x="${tx}" y="${t.y}" width="${TOOLTIP_W}" height="1" class="cropt-tip" data-cropt-tip="${esc(t.id)}" style="overflow:visible">`);
            p(`<div xmlns="http://www.w3.org/1999/xhtml" class="cropt-tip-body">${t.html}</div>`);
            p(`</foreignObject>`);
        }
    }

    p('</svg>');
    return o.join('\n');
}

export function downloadSvgString(svg: string, filename = 'criteria-options-matrix.svg'): void {
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}
