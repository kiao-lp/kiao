import { useEffect, useId, useMemo } from 'react';
import { Alert, Button, Select, Tabs } from 'antd';
import { EditorView } from '@codemirror/view';
import { CloseOutlined, FileAddOutlined, PlayCircleOutlined, SettingOutlined } from '@ant-design/icons';
import { dcmsLinkOf, storePathOf } from 'kiao-worker/utils';
import {
    CentralPanelControls, CodeMirrorEditor, IconButton, LayoutContent, Tooltip, TopBanner, extractName, message,
    saveOnKeyDown, useAuthenticatedFileUrl, useCentralStack, useCurrentFileListContext, useFileBrowsingPersistenceContext, useFileDrop,
    useToolBars, type DocumentFileSync,
} from '@kiao-dashboard-core';
import { isAudioPath } from '@kiao-dashboard-kit/media-files';
import { DemoSettings } from './DemoSettings';
import { usePlayer } from './playback';
import { documentation, useScriptFile, useScripts } from './scripts';
import { EXAMPLE, isScript, parseScript, withScriptAudio, type Cue } from './script';
import styles from './Demo.module.css';

const editorLabel = EditorView.contentAttributes.of({ 'aria-label': 'Demo script' });

function ScriptPicker() {
    const { path, select, create } = useScripts();
    const { currentPath } = useFileBrowsingPersistenceContext();
    const files = useCurrentFileListContext();
    const options = files.filter(file => !file.isDirectory && isScript(file.path)).map(file => file.path);
    if (path && !options.includes(path)) options.unshift(path);
    const { dropping, dropProps } = useFileDrop(file => {
        if (!file.isDirectory && isScript(file.path)) select(file.path);
        else message.warning('Drop a .demo.srt file here.');
    });
    return <div className="kiao-form-row">
        <div {...dropProps} className={styles.picker} data-dropping={dropping || undefined}>
            <Tooltip title={<><strong>Demo file</strong>{path && <> {dcmsLinkOf(path)}</>}</>}
                trigger={['hover', 'focus']}>
                <Select size="small" aria-label="Demo file" placeholder="Choose a .demo.srt file" value={path}
                    onChange={select} style={{ width: '100%' }} notFoundContent="No demo scripts in this folder"
                    options={options.map(value => ({ value, label: dcmsLinkOf(value), title: '' }))} />
            </Tooltip>
        </div>
        <IconButton label="New demo script" tooltip icon={<FileAddOutlined />} onClick={() => create(currentPath)} />
    </div>;
}

function AudioFilePicker({ audioFile, select }: { audioFile?: string; select: (audioFile?: string) => void }) {
    const files = useCurrentFileListContext();
    const links = files.filter(file => !file.isDirectory && isAudioPath(file.path)).map(file => dcmsLinkOf(file.path));
    if (audioFile && !links.includes(audioFile)) links.unshift(audioFile);
    const { dropping, dropProps } = useFileDrop(file => {
        if (!file.isDirectory && isAudioPath(file.path)) select(dcmsLinkOf(file.path));
        else message.warning('Choose an MP3, M4A, WAV or OGG file.');
    });

    return <div className="kiao-form-row" role="group" aria-label="Demo audio">
        <div {...dropProps} className={`${styles.picker} ${styles.audioPicker}`} data-dropping={dropping || undefined}>
            <Tooltip title={<><strong>Audio file</strong>{audioFile ? <> {audioFile}</> : ': Choose or drop an audio file.'}</>}
                trigger={['hover', 'focus']}>
                <Select size="small" aria-label="Audio file" placeholder="Choose an audio file" value={audioFile || undefined}
                    onChange={select} style={{ width: '100%' }} notFoundContent="No audio files in this folder"
                    options={links.map(value => ({ value, label: value, title: '' }))} />
            </Tooltip>
        </div>
        {audioFile !== undefined && <IconButton label="Clear audio file" tooltip icon={<CloseOutlined />}
            onClick={() => select(undefined)} />}
    </div>;
}

function Controls({ path, cues, audioFile }: { path?: string; cues?: Cue[]; audioFile?: string }) {
    const { playing, start, stop } = usePlayer();
    const { push } = useCentralStack();
    const { activeCentralTab } = useToolBars();
    const audioUrl = useAuthenticatedFileUrl(storePathOf(audioFile ?? ''));
    return <>
        {playing
            ? <IconButton label="Stop demo" tooltip={<><strong>Stop demo</strong> {extractName(playing)}</>}
                icon={<span aria-hidden="true" className={styles.stop} />} danger onClick={stop} />
            : <IconButton label="Start demo" tooltip icon={<PlayCircleOutlined />}
                disabled={!path || !cues}
                onClick={() => {
                    if (path && cues) start(path, cues, audioFile ? audioUrl : undefined);
                }} />}
        <IconButton label="Demo settings" tooltip aria-haspopup="dialog" icon={<SettingOutlined />}
            onClick={() => push({ id: 'demo-settings', label: 'Demo settings', host: activeCentralTab() ?? undefined,
                content: <DemoSettings />, documentation })} />
    </>;
}

function ScriptEditor({ path, file, documentView = false }: {
    path?: string;
    file: DocumentFileSync<string>;
    documentView?: boolean;
}) {
    const { playing, loadingAudio } = usePlayer();
    const errorId = useId();
    const { error, cues, audioFile } = useMemo(() => parseScript(file.text), [file.text]);
    const extensions = useMemo(() => [
        editorLabel,
        EditorView.contentAttributes.of(error ? { 'aria-invalid': 'true', 'aria-describedby': errorId } : {}),
    ], [!!error, errorId]);
    const controls = <Controls path={path} audioFile={audioFile} cues={file.loading || file.readError ? undefined : cues} />;
    const body = <div className={`kiao-compact-form ${styles.panel}`} data-testid="demo-editor"
        onKeyDown={event => saveOnKeyDown(event, file.flush)}>
        <div className={`kiao-form-stack ${styles.body}`}>
            {!documentView && <ScriptPicker />}
            {playing && <div className={styles.hint} role="status">{loadingAudio
                ? 'Loading demo audio…'
                : `Playing ${extractName(playing)}. Edits apply on the next run.`}</div>}
            {!path ? <div className={styles.hint}>Create a demo script or drop a .demo.srt file on the selector.</div>
                : file.loading ? <div role="status">Loading script…</div>
                : file.readError ? <Alert type="error" role="alert" title="Could not open the script."
                    description={file.readError} action={<Button size="small" onClick={file.checkNow}>Retry</Button>} />
                : <Tabs size="small" className={styles.tabs} items={[
                    { key: 'script', label: 'Script', children: <>
                        {error && <div id={errorId} role="alert" className={styles.error}>{error}</div>}
                        <div className={styles.editor}>
                            <CodeMirrorEditor key={path} value={file.text} onChange={file.onTextChange}
                                extensions={extensions} placeholder={EXAMPLE} brackets={false} />
                        </div>
                    </> },
                    { key: 'audio', label: 'Audio', children: <AudioFilePicker audioFile={audioFile}
                        select={link => file.onTextChange(withScriptAudio(file.text, link))} /> },
                ]} />}
        </div>
    </div>;
    if (documentView) return <>
        <LayoutContent additionalPanels={controls} documentation={documentation}>{body}</LayoutContent>
        <TopBanner />
    </>;
    return <>
        <CentralPanelControls caption="Demo">{controls}</CentralPanelControls>
        {body}
    </>;
}

export function DemoPanel() {
    const { path, file } = useScripts();
    return <ScriptEditor path={path} file={file} />;
}

export function DemoDocument() {
    const { currentFile } = useFileBrowsingPersistenceContext();
    const shared = useScripts();
    const path = currentFile?.path;
    const separate = useScriptFile(path === shared.path ? undefined : path);
    useEffect(() => { if (path) document.title = extractName(path); }, [path]);
    return <ScriptEditor path={path} file={path === shared.path ? shared.file : separate} documentView />;
}
