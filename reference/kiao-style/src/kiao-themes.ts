import { buildAntTheme, withControlTypography } from './kiao-ant-theme.js';
import { kiaoDiagramPalette } from './kiao-diagram.js';
import { buildMermaidTheme } from './kiao-mermaid-theme.js';
import { buildPlantUMLSkinparams } from './kiao-plantuml-theme.js';
import { asKiaoTheme, definitions, KIAO_THEMES, type KiaoTheme } from './themes/index.js';

export { isKiaoTheme, KIAO_THEMES, DEFAULT_KIAO_THEME, asKiaoTheme, themeMode } from './themes/index.js';
export type { KiaoTheme, KiaoThemeDescriptor, ThemeMode } from './themes/index.js';
export { KIAO_CONTROL_TYPOGRAPHY } from './themes/model.js';

function buildRenderers(id: KiaoTheme) {
    const definition = definitions[id];
    const palette = kiaoDiagramPalette(id);
    const ant = buildAntTheme(definition);
    return {
        tokens: { colors: definition.colors },
        ant,
        controls: withControlTypography(ant, definition.metrics),
        mermaid: buildMermaidTheme(definition, palette),
        plantuml: buildPlantUMLSkinparams(palette),
    };
}

// ConfigProvider and renderers receive a stable object across React renders.
const renderers = Object.fromEntries(KIAO_THEMES.map(({ id }) => [id, buildRenderers(id)])) as Record<KiaoTheme, ReturnType<typeof buildRenderers>>;

export function kiaoAntTheme(id: KiaoTheme) {
    return renderers[asKiaoTheme(id)].controls;
}

export function kiaoMermaidTheme(id: KiaoTheme): Record<string, unknown> {
    return renderers[asKiaoTheme(id)].mermaid;
}

export function kiaoPlantUMLTheme(id: KiaoTheme): string {
    return renderers[asKiaoTheme(id)].plantuml;
}

// Named exports are part of the package API. New themes only need a registry entry.
export const { tokens: kiaoDarkTokens, ant: kiaoDarkTheme, mermaid: kiaoMermaidDark, plantuml: kiaoPlantUMLDark } = renderers.dark;
