import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import postcss from 'postcss';
import autoprefixer from 'autoprefixer';
import cssnano from 'cssnano';
import { DEFAULT_KIAO_THEME, definitions, KIAO_THEMES } from '../src/themes/index.ts';
import { canvasCssVariables, kiaoCanvasTheme } from '../src/themes/canvas.ts';
import { modeTokens } from '../src/themes/mode-tokens.ts';

const src = new URL('../src/', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const css = postcss([autoprefixer(), cssnano({ preset: ['default', { discardComments: { removeAll: false } }] })]);

async function writeSheet(name, content) {
    const { css: compiled } = await css.process(content, { from: undefined });
    await writeFile(new URL(name, dist), compiled);
}

async function loadProStyles() {
    const font = new URL('.', import.meta.resolve('@fontsource-variable/atkinson-hyperlegible-next'));
    const [regular, italic, rules] = await Promise.all([
        readFile(new URL('wght.css', font), 'utf8'),
        readFile(new URL('wght-italic.css', font), 'utf8'),
        readFile(new URL('themes/pro.css', src), 'utf8'),
    ]);
    // Preserve Fontsource's relative URLs for plain HTML and bundlers alike.
    await cp(new URL('files/', font), new URL('files/', dist), { recursive: true });
    await mkdir(new URL('licenses/', dist), { recursive: true });
    await copyFile(new URL('LICENSE', font), new URL('licenses/atkinson-hyperlegible-next.txt', dist));
    return [regular, italic, rules].join('\n');
}

function variables(selector, tokens) {
    return selector + ' {\n' + Object.entries(tokens).map(([key, value]) => `    ${key}: ${value};`).join('\n') + '\n}\n';
}

function scope(id, fallback = DEFAULT_KIAO_THEME) {
    const selector = `[data-theme="${id}"]`;
    return id === fallback ? `:where(:root:not([data-theme])), ${selector}` : selector;
}

function themeRule(id, selector = scope(id)) {
    const { colors, metrics, diagram, mode, css: overrides } = definitions[id];
    const canvas = kiaoCanvasTheme(id);
    const canvasTokens = {};
    for (const target of ['dark', 'light']) {
        for (const [role, name] of Object.entries(canvasCssVariables(target))) {
            // A locally switched diagram takes the other mode's standalone defaults.
            canvasTokens[name] = mode === target ? canvas[role] : 'initial';
        }
    }
    return variables(selector, {
        'color-scheme': mode,
        '--bg': colors.bg, '--text': colors.text, '--accent': colors.accent, '--accent-bg': colors.accentBg,
        '--border': colors.border, '--muted': colors.muted, '--text-disabled': colors.textDisabled,
        '--link': colors.link, '--link-visited': colors.linkVisited,
        '--code': colors.code, '--code-bg': colors.codeBg,
        '--input-bg': colors.inputBg, '--input-bg-focus': colors.inputBgFocus,
        '--diagram-box-fill': diagram.boxFill, '--diagram-group-bg': diagram.groupBg,
        ...canvasTokens,
        '--kiao-font-family': metrics.fontFamily,
        '--kiao-font-size': `${metrics.fontSize}px`,
        '--kiao-control-font-family': 'var(--kiao-font-family)',
        '--kiao-control-font-size': `${metrics.controlFontSize}px`,
        '--kiao-control-font-weight': metrics.controlFontWeight,
        '--kiao-h1-align': metrics.headingAlign,
        '--kiao-control-radius': `${metrics.controlRadius}px`,
        '--kiao-card-radius': `${metrics.cardRadius}px`,
        '--kiao-warning-radius': `${metrics.warningRadius}px`,
        '--kiao-upload-radius': `${metrics.uploadRadius}px`,
        ...overrides,
    });
}

const [defaults, base, compact, tools] = await Promise.all(
    ['defaults.css', 'base.css', 'compact-card.css', 'style-tools.css'].map(name => readFile(new URL(name, src), 'utf8')),
);
await mkdir(dist, { recursive: true });
await copyFile(new URL('../stylesheet.d.ts', import.meta.url), new URL('stylesheet.d.ts', dist));

const modes = Object.entries(modeTokens).map(([mode, tokens]) => {
    const selectors = KIAO_THEMES.filter(theme => theme.mode === mode).map(({ id }) => scope(id));
    return variables(selectors.join(', '), tokens);
});
const palettes = KIAO_THEMES.map(({ id }) => themeRule(id));
const proStyles = await loadProStyles();
await writeSheet('themes.css', [defaults, ...modes, ...palettes, base, compact, proStyles].join('\n'));
await writeSheet('style-tools.css', tools);

// Existing CSS imports load the dark base first, then individual palettes.
for (const { id, mode } of KIAO_THEMES) {
    const selector = scope(id, id);
    const palette = variables(selector, modeTokens[mode]) + themeRule(id, selector);
    const rules = id === 'dark' ? defaults + palette + base + compact : palette;
    await writeSheet(`kiao-${id}.css`, rules + (id === 'pro-light' || id === 'pro-dark' ? proStyles : ''));
}
