import { KIAO_DIAGRAM_GEOMETRY as geometry, type KiaoDiagramPalette } from './kiao-diagram.js';
import type { ThemeDefinition } from './themes/model.js';

export function buildMermaidTheme({ mode, chart }: ThemeDefinition, p: KiaoDiagramPalette) {
    return {
        darkMode: mode === 'dark',

        // Background
        background: p.pageBg,

        // Primary nodes (components)
        primaryColor: p.boxFill,
        primaryBorderColor: p.boxBorder,
        primaryTextColor: p.boxText,

        // Secondary nodes
        secondaryColor: p.noteBg,
        secondaryBorderColor: p.boxBorder,
        secondaryTextColor: p.boxText,

        // Tertiary nodes
        tertiaryColor: chart.tertiary,
        tertiaryBorderColor: p.boxBorder,
        tertiaryTextColor: p.boxText,

        // Notes
        noteBkgColor: p.noteBg,
        noteTextColor: p.edge,
        noteBorderColor: p.boxBorder,

        // Edges & labels
        lineColor: p.edge,
        textColor: p.boxText,
        edgeLabelBackground: p.pageBg,

        // Clusters (subgraphs → archdia containers)
        clusterBkg: p.groupBg,
        clusterBorder: p.boxBorder,

        // Fonts
        fontFamily: geometry.boxFontFamily,
        fontSize: `${geometry.boxFontSize}px`,

        // Flowchart specifics
        ...(chart.dropShadow && { dropShadow: chart.dropShadow }),
        mainBkg: p.boxFill,
        nodeBorder: p.boxBorder,
        nodeTextColor: p.boxText,
        titleColor: p.boxText,

        // Sequence diagram
        actorBkg: p.boxFill,
        actorBorder: p.boxBorder,
        actorTextColor: p.boxText,
        actorLineColor: p.edge,
        signalColor: p.edge,
        signalTextColor: p.boxText,
        activationBkgColor: chart.activation ?? p.noteBg,
        activationBorderColor: p.boxBorder,
        labelBoxBkgColor: p.boxFill,
        labelBoxBorderColor: p.boxBorder,
        labelTextColor: p.boxText,
        loopTextColor: p.edge,

        // State diagram
        labelColor: p.boxText,
        altBackground: chart.alternate ?? chart.tertiary,

        // Pie chart
        pie1: chart.series[0],
        pie2: chart.series[1],
        pie3: chart.series[2],
        pie4: chart.series[3],
        pie5: chart.series[4],
        pie6: chart.series[5],
        pie7: chart.series[6],
        pie8: chart.series[7],
        pieTitleTextColor: p.boxText,
        pieSectionTextColor: chart.seriesText ?? p.boxText,
        pieLegendTextColor: p.edge,
        pieSectionTextSize: '14px',
        pieStrokeColor: chart.grid,
        pieStrokeWidth: '1.5px',

        // Class diagram
        classText: p.boxText,

        // Git graph
        git0: chart.series[0],
        git1: chart.series[1],
        git2: chart.series[2],
        git3: chart.series[3],
        git4: chart.series[4],
        git5: chart.series[5],
        git6: chart.series[6],
        git7: chart.series[7],
        gitBranchLabel0: chart.seriesText ?? p.boxText,
        gitBranchLabel1: chart.seriesText ?? p.boxText,
        gitBranchLabel2: chart.seriesText ?? p.boxText,
        gitBranchLabel3: chart.seriesText ?? p.boxText,
        gitInv0: p.pageBg,

        // ER diagram
        entityBkg: p.boxFill,
        entityBorderColor: p.boxBorder,
        entityTextColor: p.boxText,
        relationColor: p.edge,
        relationLabelColor: p.edge,
        relationLabelBackground: p.pageBg,

        // Gantt chart
        sectionBkgColor: chart.alternate ?? chart.tertiary,
        altSectionBkgColor: chart.alternateSection ?? p.boxFill,
        gridColor: chart.grid,
        todayLineColor: chart.today ?? chart.series[0],
        taskBkgColor: chart.task ?? chart.series[0],
        taskTextColor: chart.taskText ?? p.boxText,
        activeTaskBkgColor: chart.activeTask,
        activeTaskBorderColor: chart.activeBorder ?? chart.series[0],
        doneTaskBkgColor: chart.doneTask,
        doneTaskBorderColor: p.boxBorder,
        taskBorderColor: p.boxBorder,
        taskTextDarkColor: chart.taskDarkText ?? p.boxText,
        taskTextLightColor: chart.taskLightText ?? p.boxText,

        // Requirement diagram
        requirementBackground: p.boxFill,
        requirementBorderColor: p.boxBorder,
        requirementTextColor: p.boxText,
        relationLabelFontSize: `${geometry.edgeLabelFontSize}px`,
    } as const;
}
