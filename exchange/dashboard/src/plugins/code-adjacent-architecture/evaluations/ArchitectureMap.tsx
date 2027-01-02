import { useEffect, useMemo, useRef, useState } from 'react';
import { MinusOutlined, PlusOutlined, ExpandOutlined } from '@ant-design/icons';
import { themeMode } from 'kiao-style';
import { AsyncList, IconButton, useTheme } from '@kiao-dashboard-core';
import {
    ArchDiaStyle, ArchDiaSvgRenderer, computeContentBox, computeElkLayout, getNormalizedPositions,
    type ArchDiaLayout, type DiagramScene,
} from '@kiao-dashboard-kit/archdia';
import { layers, sceneFor, type Layer } from './scene';
import { Picker, type ViewProps } from './shared';
import styles from './Evaluations.module.css';

function Diagram({ scene, wide, selected, onSelect }: {
    scene: DiagramScene; wide: boolean; selected?: string; onSelect?: (key: string) => void;
}) {
    const { theme } = useTheme();
    const [layout, setLayout] = useState<ArchDiaLayout>();
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    const [zoom, setZoom] = useState<number>();
    const canvas = useRef<HTMLDivElement>(null);
    useEffect(() => {
        let ignore = false;
        setLayout(undefined);
        setFailed(false);
        setZoom(undefined);
        if (!scene.components.length) return;
        computeElkLayout(scene, { direction: wide ? 'RIGHT' : 'DOWN' }).then(result => {
            if (ignore) return;
            const box = computeContentBox(result.positions, scene.components, {});
            if (!box) throw new Error('Empty layout');
            const size = { width: box.width, height: box.height };
            const positions = getNormalizedPositions(result.positions, scene.components, [], size)!;
            setLayout({ size, positions });
        }).catch(() => { if (!ignore) setFailed(true); });
        return () => { ignore = true; };
    }, [scene, retry, wide]);
    if (!scene.components.length) return <AsyncList empty="No links in this layer for the current selection." />;
    if (failed) return <AsyncList error="Could not arrange this diagram. Try again or select a smaller scope."
        onRetry={() => setRetry(v => v + 1)} />;
    if (!layout) return <AsyncList loading loadingLabel="Arranging diagram" />;
    function resize(change: number) {
        if (!canvas.current || !layout) return;
        const width = canvas.current.querySelector('svg')?.getBoundingClientRect().width ?? layout.size.width;
        setZoom(Math.max(0.25, Math.min(3, width / layout.size.width + change)));
    }
    return <div className={styles.diagram}>
        <ArchDiaStyle />
        <div className={styles.zoom}>
            <IconButton tooltip label="Zoom out" icon={<MinusOutlined />} disabled={zoom === 0.25}
                onClick={() => resize(-0.25)} />
            <IconButton tooltip label="Fit diagram" icon={<ExpandOutlined />} onClick={() => setZoom(0)} />
            <IconButton tooltip label="Zoom in" icon={<PlusOutlined />} disabled={zoom !== undefined && zoom >= 3}
                onClick={() => resize(0.25)} />
        </div>
        <div ref={canvas} className={styles.canvas}>
            <div style={{ width: zoom ? layout.size.width * zoom : '100%', maxWidth: zoom ? undefined : layout.size.width,
                minWidth: zoom === undefined ? Math.round(layout.size.width * 0.85) : undefined,
                ...(zoom === 0 && { maxWidth: 'min(100%, ' + (50 * layout.size.width / layout.size.height) + 'vh)' }) }}>
                <ArchDiaSvgRenderer scene={scene} layout={layout} theme={themeMode(theme)}
                    selectedComponent={selected} onComponentSelect={onSelect} />
            </div>
        </div>
    </div>;
}

export default function ArchitectureMap({ model, selected, select }: ViewProps) {
    const [layer, setLayer] = useState<Layer>('runtime');
    const section = useRef<HTMLDivElement>(null);
    const [wide, setWide] = useState(false);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 840));
        observer.observe(section.current!);
        return () => observer.disconnect();
    }, []);
    const { scene, ids } = useMemo(() => sceneFor(model, layer, selected?.id), [model, layer, selected]);
    const groups = model.elements.filter(e => !e.parent);
    const children = model.elements.filter(e => e.parent && e.parent === (selected?.parent ?? selected?.id));
    const visible = children.length ? children : groups;
    const types = [...new Set(visible.map(e => e.kind))];
    return <div className={styles.section} ref={section}>
        <div className={styles.row}>
            <Picker label="Relationship layer" value={layer} onChange={key => setLayer(key as Layer)}
                options={Object.entries(layers).filter(([key]) => (model.status || key === 'runtime') &&
                    (key !== 'allowed' || model.boundaries)).map(([value, label]) => ({ value, label }))} />
            <span className={styles.caption}>
                {layer === 'runtime' && !model.status && 'Declared calls.'}
                {model.status && (layer === 'runtime' || layer === 'imports') && <>
                    <span className={styles.solid}>{layer === 'runtime' ? 'Verified' : 'Allowed'}</span>
                    <span className={styles.dashed}>{layer === 'runtime' ? 'Unverified' : 'Review'}</span>
                    <span className={styles.thick}>{layer === 'runtime' ? 'Mismatch' : 'Forbidden'}</span>
                </>}
                {layer === 'allowed' && 'Permissions include dependencies with no observed imports.'}
                {layer === 'build' && 'Each arrow points to a prerequisite task.'}
                {layer === 'assembly' && 'Available plugins, independent of the active selection.'}
                {layer === 'prerequisites' && 'Local dependencies declared in manifests.'}
                {' '}Numbers count {layer === 'imports' ? 'imports' : 'links'}.
            </span>
        </div>
        <Diagram scene={scene} wide={wide} selected={ids.get(selected?.id ?? '')} onSelect={layer === 'build' ? undefined : key => {
            const id = scene.components.find(c => c.alias === key)?.name;
            if (id && model.elements.some(e => e.id === id)) select(id === selected?.id ? '' : id);
        }} />
        <div className={styles.inventory}>
            {types.map(kind => <div key={kind}>
                <b>{kind}</b>
                {visible.filter(e => e.kind === kind).map(e => {
                    const n = model.elements.filter(child => child.parent === e.id).length;
                    return <button key={e.id} aria-pressed={e.id === selected?.id} onClick={() => select(e.id)}>
                        {e.id}{n > 0 && <span> · {n}</span>}
                    </button>;
                })}
            </div>)}
        </div>
    </div>;
}
