import { SoundOutlined } from '@ant-design/icons';
import { Checkbox, InputNumber, Select } from 'antd';
import { CENTER_2_BAR_ID, CENTER_BAR_ID, CentralPanelControls, Tooltip, useToolBars } from '@kiao-dashboard-core';
import { usePlayer } from './playback';
import styles from './Demo.module.css';

const targets = [
    { value: 'global', label: 'Whole Dashboard', title: '' },
    { value: CENTER_BAR_ID, label: 'First central area', title: '' },
    { value: CENTER_2_BAR_ID, label: 'Second central area', title: '' },
];

export function DemoSettings() {
    const { settings, configure } = usePlayer();
    const { secondCentralArea } = useToolBars();
    return <>
        <CentralPanelControls caption="Demo settings" />
        <div className="kiao-compact-form">
            <div className={`kiao-form-stack ${styles.settings}`}>
                <div className="kiao-form-row">
                    <label className="kiao-form-stack kiao-control-text">
                        Subtitle size (px)
                        <InputNumber size="small" aria-label="Subtitle size (px)" min={12} max={120} precision={0}
                            value={settings.fontSize} onChange={fontSize => fontSize && configure({ fontSize })} />
                    </label>
                    <label className="kiao-form-stack kiao-control-text">
                        Highlight thickness (px)
                        <InputNumber size="small" aria-label="Highlight thickness (px)" min={1} max={24} precision={0}
                            value={settings.thickness} onChange={thickness => thickness && configure({ thickness })} />
                    </label>
                    <label className="kiao-form-stack kiao-control-text">
                        Subtitle area
                        <Select size="small" aria-label="Subtitle area" options={targets} value={settings.area}
                            onChange={area => configure({ area })} />
                    </label>
                </div>
                {!secondCentralArea && settings.area === CENTER_2_BAR_ID &&
                    <p role="status">Show the second central area to see subtitles there.</p>}
                <div className="kiao-form-row">
                    <Tooltip title={<><strong>Play audio</strong>: Play each script’s audio file when the demo starts.</>}
                        trigger={['hover', 'focus']}>
                        <span>
                            <Checkbox aria-label="Play audio" checked={settings.playAudio}
                                onChange={event => configure({ playAudio: event.target.checked })}>
                                <SoundOutlined aria-hidden="true" />
                            </Checkbox>
                        </span>
                    </Tooltip>
                </div>
            </div>
        </div>
    </>;
}
