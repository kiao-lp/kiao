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
            ...ant.components,
            Button: {
                colorPrimary: colors.accent,
                primaryColor: colors.accentBg,
                borderRadius: metrics.controlRadius,
                controlHeight: metrics.antControlHeight,
                ...ant.components?.Button,
            },
            Input: {
                colorBgContainer: colors.inputBg,
                colorBorder: colors.border,
                activeBorderColor: colors.accent,
                hoverBorderColor: colors.accent,
                ...ant.components?.Input,
            },
            Card: {
                colorBgContainer: colors.accentBg,
                borderRadiusLG: metrics.antCardRadius,
                ...(ant.cardHeader && { headerBg: ant.cardHeader }),
                ...ant.components?.Card,
            },
            Typography: { colorTextHeading: ant.heading, ...ant.components?.Typography },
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
            InputNumber: { ...components?.InputNumber, ...sizes },
            Select: { ...components?.Select, ...sizes, optionSelectedFontWeight: fontWeight },
            Dropdown: { ...components?.Dropdown, ...sizes },
            Menu: { ...components?.Menu, ...sizes },
            Checkbox: { ...components?.Checkbox, ...sizes },
            Radio: { ...components?.Radio, ...sizes },
            Switch: { ...components?.Switch, ...sizes },
            Segmented: { ...components?.Segmented, ...sizes },
            ColorPicker: { ...components?.ColorPicker, ...sizes },
        },
    };
}
