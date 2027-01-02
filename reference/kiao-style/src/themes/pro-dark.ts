import { proMetrics, type ThemeDefinition } from './model.ts';

const slate = '#111D28';
const surface = '#192A38';
const raised = '#203443';
const ink = '#E7EEF3';
const secondaryInk = '#B5C6D3';
const disabledInk = '#95A8B6';
const turquoise = '#78D8CA';
const amber = '#FFD18A';
const link = '#92CCFF';
const success = '#8BDEB2';
const danger = '#FFA6AE';
const hover = '#263B4C';
const selection = '#19404C';

export const proDark: ThemeDefinition = {
    label: 'Pro dark',
    mode: 'dark',
    colors: {
        bg: slate, accentBg: surface, text: ink, muted: secondaryInk, accent: turquoise,
        border: '#70889A', textDisabled: disabledInk,
        link, linkVisited: '#CFBCF6', code: '#F3BBD8', codeBg: '#273343',
        inputBg: '#0D1720', inputBgFocus: '#142533',
    },
    metrics: proMetrics,
    css: {
        '--heading-1': ink, '--heading-2': turquoise, '--heading-3': ink,
        '--heading-4': ink, '--heading-5': secondaryInk, '--heading-6': secondaryInk,
        '--text-bold': 'currentColor', '--text-italic': 'currentColor',
        '--table-odd': surface, '--table-even': '#1F3242',
        '--notice-bg': '#193739', '--inner-area-bg': raised, '--warning-bg': '#403526',
        '--state-pointed-bg': hover, '--state-selected-bg': selection,
        '--card-resting-fill': raised, '--card-shadow': '0 2px 6px rgb(0 8 16 / 25%)',
        '--selection-rail': `inset 3px 0 ${turquoise}`,
        '--focus-ink': amber,
        '--button-hover-bg': hover, '--button-hover-ink': ink,
        '--status-info': link, '--status-success': success, '--status-attention': amber, '--status-danger': danger,
        '--feedback-success': success, '--feedback-error': danger,
        '--kiao-warning-surface': 'var(--warning-bg)', '--warning-foreground': amber,
        '--warning-border': amber, '--error-heading': danger,
        '--flow-node-draft': secondaryInk, '--flow-node-todo': turquoise, '--flow-node-ready': amber,
        '--flow-node-blocked': '#F2ACD5', '--flow-node-running': link, '--flow-node-waiting-refresh': '#FFB58F',
        '--flow-node-interrupted': '#CFBCF6', '--flow-node-done': success, '--flow-node-error': danger,
        '--editor-gutter-ink': secondaryInk, '--editor-divider': 'var(--border)',
        '--editor-markdown-code-ink': 'var(--code)', '--editor-active-line-bg': surface,
        '--markdown-copy-ink': turquoise, '--markdown-copy-hover-ink': ink, '--markdown-copy-hover-bg': selection,
        '--diff-dirty-ink': amber, '--diff-error-ink': danger,
        '--diff-removed-line': '#382930', '--diff-removed-text': '#613540',
        '--diff-added-line': '#153636', '--diff-added-text': '#20524B',
        '--unit-vocab-text': success, '--unit-question-text': link, '--unit-title-text': ink,
        '--unit-border-vocab': success, '--unit-border-question': link,
        '--unit-border-exercise': '#CFBCF6', '--unit-border-para': 'var(--border)',
        '--chat-bubble': '#164451', '--chat-on-action': ink, '--chat-action': turquoise,
        '--chat-pending-bubble': 'transparent', '--chat-between-bubble': '#205264',
        '--chat-permission-ink': amber, '--chat-error': danger, '--chat-error-border': danger,
        '--chat-usage-rail': '#25394B', '--chat-usage-fill': '#43948E', '--chat-usage-limit-fill': '#D26474',
        '--mindmap-relation': secondaryInk,
        '--color-red-bg': '#492C37', '--mindmap-relation-red': danger,
        '--color-orange-bg': '#493326', '--mindmap-relation-orange': '#FFB58F',
        '--color-yellow-bg': '#423C22', '--mindmap-relation-yellow': amber,
        '--color-green-bg': '#203D33', '--mindmap-relation-green': success,
        '--color-teal-bg': '#173E42', '--mindmap-relation-teal': turquoise,
        '--color-blue-bg': '#203B55', '--mindmap-relation-blue': link,
        '--color-violet-bg': '#383454', '--mindmap-relation-violet': '#CFBCF6',
        '--color-pink-bg': '#482D44', '--mindmap-relation-pink': '#F2ACD5',
        '--color-brown-bg': '#3D332F', '--mindmap-relation-brown': '#DEBFA4',
        '--color-grey-bg': '#303B47', '--mindmap-relation-grey': secondaryInk,
    },
    ant: {
        heading: ink, cardHeader: raised, success, warning: amber,
        token: {
            colorError: danger, colorTextHeading: ink, colorTextPlaceholder: secondaryInk,
            colorTextDescription: secondaryInk, colorTextTertiary: secondaryInk,
            colorTextQuaternary: disabledInk, colorTextDisabled: disabledInk,
            colorPrimaryHover: '#A1E9DD', colorPrimaryActive: '#60C6B9', colorLinkHover: '#BCE0FF',
            colorBgElevated: raised, colorBgSpotlight: '#0B141C', colorBorderSecondary: '#435B6D',
            colorPrimaryBg: selection, colorPrimaryBgHover: '#1E4351',
            controlItemBgActive: selection, controlItemBgHover: hover,
            colorPrimaryBorder: turquoise, controlOutline: amber, lineWidthFocus: 3,
        },
        components: {
            Button: { primaryShadow: 'none', dangerColor: slate },
            Input: { activeShadow: 'none' },
            Dropdown: { colorTextLightSolid: slate },
            Checkbox: { colorWhite: slate },
            Radio: { colorWhite: slate, buttonSolidCheckedColor: slate },
            Switch: { handleBg: slate, colorTextLightSolid: slate },
        },
    },
    diagram: { boxFill: surface, groupBg: '#152432', noteBg: '#403526', headerBg: selection, accent: turquoise },
    chart: {
        series: [turquoise, amber, link, danger, '#B6D686', '#B9A4E8', '#E9A880', '#9CAFC2'],
        seriesText: slate, dropShadow: 'none', tertiary: raised, grid: secondaryInk, today: danger,
        task: '#214A62', activeTask: '#17534F', activeBorder: turquoise, doneTask: '#324352',
    },
};
