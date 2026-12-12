import type { ThemeDefinition } from './model.ts';

const paper = '#F7F5EF';
const surface = '#FFFDF8';
const ink = '#192F38';
const secondaryInk = '#43565C';
const disabledInk = '#586560';
const petrol = '#005861';
const ochre = '#805014';
const link = '#075477';
const success = '#24583F';
const danger = '#8B3047';
const hover = '#E9E5DA';
const selection = '#D0E4E1';

export const proLight: ThemeDefinition = {
    label: 'Pro light',
    mode: 'light',
    colors: {
        bg: paper, accentBg: surface, text: ink, muted: secondaryInk, accent: petrol,
        border: '#687671', textDisabled: disabledInk,
        link, linkVisited: '#633D73', code: '#713954', codeBg: '#F1EAE6',
        inputBg: '#FFFFFF', inputBgFocus: '#FFFFFF',
    },
    metrics: {
        fontFamily: '"Atkinson Hyperlegible Next Variable", "Segoe UI", system-ui, sans-serif',
        fontSize: 16, controlFontSize: 15, controlFontWeight: 400,
        headingAlign: 'start', controlRadius: 4, cardRadius: 5, warningRadius: 3, uploadRadius: 5,
        antRadius: 4, antRadiusLarge: 5, antRadiusSmall: 3, antCardRadius: 5, antControlHeight: 36,
    },
    css: {
        '--heading-1': ink, '--heading-2': petrol, '--heading-3': ink,
        '--heading-4': ink, '--heading-5': secondaryInk, '--heading-6': secondaryInk,
        '--text-bold': 'currentColor', '--text-italic': 'currentColor',
        '--table-odd': surface, '--table-even': '#EFEEE6',
        '--notice-bg': '#E6EFE9', '--inner-area-bg': '#EEECE3', '--warning-bg': '#F8E8BF',
        '--state-pointed-bg': hover, '--state-selected-bg': selection,
        '--card-resting-fill': '#D1DCD7', '--card-shadow': '0 1px 3px rgb(25 47 56 / 10%)',
        '--selection-rail': `inset 3px 0 ${petrol}`,
        '--focus-ink': ochre,
        '--button-hover-bg': '#E0ECE8', '--button-hover-ink': ink,
        '--status-info': link, '--status-success': success, '--status-attention': ochre, '--status-danger': danger,
        '--feedback-success': success, '--feedback-error': danger,
        '--kiao-warning-surface': 'var(--warning-bg)', '--warning-foreground': ochre,
        '--warning-border': ochre, '--error-heading': danger,
        '--flow-node-draft': secondaryInk, '--flow-node-todo': '#25575C', '--flow-node-ready': ochre,
        '--flow-node-blocked': '#703761', '--flow-node-running': link, '--flow-node-waiting-refresh': '#81421E',
        '--flow-node-interrupted': '#554681', '--flow-node-done': success, '--flow-node-error': danger,
        '--editor-gutter-ink': secondaryInk, '--editor-divider': 'var(--border)',
        '--editor-markdown-code-ink': 'var(--code)', '--editor-active-line-bg': '#EDF2EE',
        '--markdown-copy-ink': petrol, '--markdown-copy-hover-ink': ink, '--markdown-copy-hover-bg': selection,
        '--diff-dirty-ink': ochre, '--diff-error-ink': danger,
        '--diff-removed-line': '#F6E5D8', '--diff-removed-text': '#ECC7AA',
        '--diff-added-line': '#E0EFEE', '--diff-added-text': '#B5DCDA',
        '--unit-vocab-text': success, '--unit-question-text': link, '--unit-title-text': 'var(--text)',
        '--unit-border-vocab': '#15803D', '--unit-border-question': link,
        '--unit-border-exercise': '#633D73', '--unit-border-para': 'var(--border)',
        '--chat-bubble': petrol, '--chat-action': petrol, '--chat-between-bubble': '#32646C',
        '--chat-permission-ink': ochre, '--chat-error': danger,
        '--chat-usage-rail': '#E8EFEB', '--chat-usage-fill': '#4B8287', '--chat-usage-limit-fill': '#BE7184',
        '--chat-q-surface': '#EDF3EF', '--chat-q-edge': 'var(--border)', '--chat-q-line': petrol,
        '--chat-q-accent': petrol, '--chat-q-chip': selection, '--chat-q-muted': secondaryInk,
        '--mindmap-relation': secondaryInk,
        '--color-red-bg': '#F5DDDA', '--mindmap-relation-red': '#933F42',
        '--color-orange-bg': '#F4DDC5', '--mindmap-relation-orange': '#854715',
        '--color-yellow-bg': '#F7EBC0', '--mindmap-relation-yellow': '#735808',
        '--color-green-bg': '#E4EAD5', '--mindmap-relation-green': '#426329',
        '--color-teal-bg': '#D6EBE5', '--mindmap-relation-teal': petrol,
        '--color-blue-bg': '#DCE9EF', '--mindmap-relation-blue': link,
        '--color-violet-bg': '#E8E2F2', '--mindmap-relation-violet': '#5E4780',
        '--color-pink-bg': '#F1E1EA', '--mindmap-relation-pink': '#853E66',
        '--color-brown-bg': '#EAE0D4', '--mindmap-relation-brown': '#694A30',
        '--color-grey-bg': '#E5E8E4', '--mindmap-relation-grey': secondaryInk,
    },
    ant: {
        heading: ink, cardHeader: '#F0EEE5', success, warning: ochre,
        token: {
            colorError: danger, colorTextPlaceholder: secondaryInk, colorTextTertiary: secondaryInk,
            colorTextDescription: secondaryInk, colorTextQuaternary: disabledInk, colorTextDisabled: disabledInk,
            colorPrimaryHover: '#174C53', colorLinkHover: '#003B55', colorBgElevated: surface,
            colorPrimaryBg: selection, controlItemBgActive: selection, controlItemBgHover: hover,
            colorPrimaryBorder: petrol, controlOutline: ochre, lineWidthFocus: 3,
        },
    },
    diagram: { boxFill: surface, groupBg: '#F0EFE6', noteBg: '#F6E9C8', headerBg: selection, accent: petrol },
    chart: {
        series: ['#7BB5BD', '#E3AB61', '#A6BADC', '#CE94A4', '#B7C68A', '#B7A4CC', '#E2C98A', '#A8B9B6'],
        seriesText: ink, tertiary: '#E4EBEF', grid: secondaryInk, today: danger,
        task: '#AECFCE', activeTask: '#F1CE87', activeBorder: ochre, doneTask: '#C5CFCB',
    },
};
