import { theme, type ThemeConfig } from 'antd';
import type { ThemeDefinition } from './themes/model.js';

export function buildAntTheme({ colors, metrics, ant, mode }: ThemeDefinition): ThemeConfig {
    return {
        algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
            colorPrimary: colors.accent,
            colorInfo: colors.link,
            colorLink: colors.link,
            colorSuccess: ant.success,
            colorWarning: ant.warning,
            colorError: colors.code,
            colorBgBase: colors.bg,
            colorBgContainer: colors.accentBg,
            colorBgLayout: colors.bg,
            colorText: colors.text,
            colorTextSecondary: colors.muted,
            colorBorder: colors.border,
            colorSplit: colors.border,
            fontFamily: metrics.fontFamily,
            fontSize: metrics.fontSize,
            borderRadius: metrics.antRadius,
            borderRadiusLG: metrics.antRadiusLarge,
            borderRadiusSM: metrics.antRadiusSmall,
            ...ant.token,
        },
        components: {
            Button: {
                colorPrimary: colors.accent,
                primaryColor: colors.accentBg,
                borderRadius: metrics.controlRadius,
                controlHeight: metrics.antControlHeight,
            },
            Input: {
                colorBgContainer: colors.inputBg,
                colorBorder: colors.border,
                activeBorderColor: colors.accent,
                hoverBorderColor: colors.accent,
            },
            Card: {
                colorBgContainer: colors.accentBg,
                borderRadiusLG: metrics.antCardRadius,
                ...(ant.cardHeader && { headerBg: ant.cardHeader }),
            },
            Typography: { colorTextHeading: ant.heading },
        },
    };
}

/** Dashboard commands share one type size across Ant Design's control sizes. */
export function withControlTypography(config: ThemeConfig, { controlFontSize: fontSize, controlFontWeight: fontWeight }: ThemeDefinition['metrics']): ThemeConfig {
    const sizes = { fontSize, fontSizeSM: fontSize, fontSizeLG: fontSize };
    const { components } = config;
    return {
        ...config,
        components: {
            ...components,
            Button: { ...components?.Button, ...sizes, fontWeight },
            Input: { ...components?.Input, ...sizes },
            InputNumber: sizes,
            Select: { ...sizes, optionSelectedFontWeight: fontWeight },
            Dropdown: sizes,
            Menu: sizes,
            Checkbox: sizes,
            Radio: sizes,
            Switch: sizes,
            Segmented: sizes,
            ColorPicker: sizes,
        },
    };
}
