import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Dropdown } from 'antd';
import { BookOutlined, LinkOutlined, ZoomInOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { CentralPanelControls } from '../dashboard-ui/documents/CentralStack-ctx';
import { useToolBars } from '../dashboard-ui/toolbars/ToolBars-ctx';
import type { BarSpec } from '../dashboard-ui/toolbars/barsModel';
import { ConfiguredMarkdown } from '../markdown/ConfiguredMarkdown';
import { MARKDOWN_PREVIEW_ZOOM_LEVELS, usePreviewZoomAnchor } from '../markdown/previewAnchor';
import { usePassageHighlight } from '../text-fragment';
import { setClipboard } from '../ui-foundation/clipboard/clipboard';
import { message } from '../ui-foundation/feedback/message';
import { KEEP_MENU_IN_VIEWPORT } from '../ui-foundation/interactions/menuPlacement';
import { IconButton } from '../ui-foundation/toolbar/IconButton';
import { useGlobalViewState } from '../view-state';
import { decodeManualPath, manualMarkdown, resolveManualImage, resolveManualLink } from './manualContent';
import { MANUAL_INDEX, MANUAL_TAB_ID, manualShareUrl, useManualNavigation } from './manualNavigation';
import './ManualPanel.css';

const ManualLink: React.FC<React.ComponentPropsWithoutRef<'a'> & { from: string }> = ({ from, href, ...props }) => {
    const { target, state } = useManualNavigation();
    if (!href) return <a {...props} />;
    const link = resolveManualLink(from, href);
    if ('page' in link) return <Link {...props} to={target(link.page)} state={state} />;
    return <a {...props} href={link.href} />;
};

const percent = (zoom: number) => `${Math.round(zoom * 100)}%`;

const ManualZoom: React.FC<{ zoom: number; onZoom: (level: number) => void }> = ({ zoom, onZoom }) => {
    const [open, setOpen] = useState(false);
    return <Dropdown {...KEEP_MENU_IN_VIEWPORT} autoFocus trigger={['click']} placement="bottomRight"
        open={open} onOpenChange={setOpen} menu={{
            selectable: true, selectedKeys: [String(zoom)],
            items: MARKDOWN_PREVIEW_ZOOM_LEVELS.map(level => ({ key: String(level), label: percent(level) })),
            onClick: ({ key }) => { onZoom(Number(key)); setOpen(false); },
        }}>
        <IconButton label="Manual zoom" tooltip={<><strong>Manual zoom</strong>: {percent(zoom)}</>}
            icon={<ZoomInOutlined aria-hidden />} aria-haspopup="menu" aria-expanded={open} />
    </Dropdown>;
};

const ManualArticle: React.FC<{ path: string; hash: string; markdown: string; zoom: number; visible: boolean }> = ({
    path, hash, markdown, zoom, visible,
}) => {
    const preview = useRef<HTMLElement>(null);
    const rememberPlace = usePreviewZoomAnchor(preview, zoom);
    const { active: passage } = usePassageHighlight(preview, hash, visible);
    const renderLink = useCallback((props: React.ComponentPropsWithoutRef<'a'>) => <ManualLink {...props} from={path} />, [path]);
    const resolveImage = useCallback((src: string) => resolveManualImage(path, src), [path]);

    useLayoutEffect(() => {
        const pane = preview.current;
        if (!pane || !visible || !hash || passage) return;
        const id = decodeManualPath(hash.slice(1));
        const heading = [...pane.querySelectorAll('[id]')].find(element => element.id === id);
        if (!heading) return;

        // A tab can mount before its scroller has a box. Reveal the heading once layout is ready.
        const observer = new ResizeObserver(() => {
            if (!pane.clientHeight || !heading.getClientRects().length) return;
            pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
            observer.disconnect();
        });
        observer.observe(pane);
        return () => observer.disconnect();
    }, [hash, passage, visible]);

    return <section className="cms-manual" aria-label="User manual" tabIndex={0} ref={preview} onScroll={rememberPlace}>
        <div className="cms-manual-reading-column" style={{ zoom }}>
            <ConfiguredMarkdown renderLink={renderLink} resolveImage={resolveImage} revealLinkTargets={false}>
                {markdown}
            </ConfiguredMarkdown>
        </div>
    </section>;
};

const ManualPanel: React.FC<{ bar: BarSpec; close: React.ReactNode }> = ({ bar, close }) => {
    const { page, visit, go } = useManualNavigation();
    const address = page || MANUAL_INDEX;
    const [path, ...fragment] = address.split('#');
    const hash = fragment.length ? `#${fragment.join('#')}` : '';
    const markdown = manualMarkdown(path);
    const [zoom, setZoom] = useGlobalViewState('manualZoom', 1);
    const bars = useToolBars();
    const visible = bars.activeIn(bar.id) === MANUAL_TAB_ID && bars.isSideOn(bar.side);
    const title = markdown?.match(/^# (.+)$/m)?.[1].replaceAll('`', '');

    const copyAddress = async () => {
        try {
            await setClipboard(manualShareUrl(address));
            message.success('Link to the manual copied.');
        } catch {
            message.error('The clipboard is not available in this browser.');
        }
    };

    if (page === null) return null;
    return <>
        <CentralPanelControls caption={title}>
            <div className="cms-manual-actions">
                <ManualZoom zoom={zoom} onZoom={setZoom} />
                <IconButton label="Manual contents" tooltip icon={<BookOutlined aria-hidden />} onClick={() => go(MANUAL_INDEX)} />
                <IconButton label="Copy manual link" tooltip icon={<LinkOutlined aria-hidden />} onClick={copyAddress} />
                <span className="cms-manual-close">{close}</span>
            </div>
        </CentralPanelControls>
        {markdown === undefined
            ? <section className="cms-manual" aria-label="User manual">
                <p role="status">This page is unavailable. <ManualLink from={MANUAL_INDEX} href={MANUAL_INDEX}>Go to the manual contents</ManualLink>.</p>
            </section>
            : <ManualArticle key={`${visit}:${address}`} path={path} hash={hash} markdown={markdown} zoom={zoom} visible={visible} />}
    </>;
};

export default ManualPanel;
