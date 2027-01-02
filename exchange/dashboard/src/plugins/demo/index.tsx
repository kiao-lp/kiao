import { PlaySquareOutlined } from '@ant-design/icons';
import { AREA_OVERLAY_CAPABILITY, extractName, lazyComponent, type DashboardPlugin, type FileLabelCmp } from '@kiao-dashboard-core';
import type { Capabilities } from '@kiao-dashboard-kit/capabilities';
import { PlaybackProvider, Subtitles, useHighlights } from './playback';
import { DEMO_TAB, documentation, ScriptsProvider } from './scripts';
import { DEMO_SUFFIX, isScript } from './script';

const DemoPanel = lazyComponent(() => import('./DemoPanel').then(m => ({ default: m.DemoPanel })));
const DemoDocument = lazyComponent(() => import('./DemoPanel').then(m => ({ default: m.DemoDocument })));
const fileLabelCmp: FileLabelCmp = ({ file }) => <><PlaySquareOutlined /> {extractName(file.path)}</>;

export const plugin = {
    id: 'demo',
    providers: [PlaybackProvider, ScriptsProvider],
    capabilities: {
        [AREA_OVERLAY_CAPABILITY]: Subtitles,
        'board.highlights': useHighlights,
    } satisfies Partial<Capabilities>,
    fileExtensions: [DEMO_SUFFIX],
    fileConfigFor: file => !file.isDirectory && isScript(file.path) ? { fileLabelCmp, mainView: DemoDocument } : null,
    toolBars: [{
        id: DEMO_TAB, title: 'Demo', icon: <PlaySquareOutlined />, defaultBar: 'right',
        render: () => <DemoPanel />, documentation,
    }],
} satisfies DashboardPlugin;
