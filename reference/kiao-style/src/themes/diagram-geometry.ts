export const DIAGRAM_FONT = 'Inter';

/** Shapes shared by every diagram renderer, in every theme. */
export const KIAO_DIAGRAM_GEOMETRY = {
    /** Corner radius of a box, in px. */
    boxRadius: 8,
    /**
     * The `RoundCorner` skinparam that draws an 8px radius: PlantUML renders
     * half the value it is given, so this is twice `boxRadius`.
     */
    plantUmlRoundCorner: 16,
    /** Text size inside a box, in px. */
    boxFontSize: 16,
    /** Text size on a line or arrow, in px. */
    edgeLabelFontSize: 14,
    /** Typeface of every diagram text. */
    boxFontFamily: `'${DIAGRAM_FONT}', 'Segoe UI', sans-serif`,
    /** Horizontal padding inside a box, in px a side. */
    boxPadX: 10,
} as const;
