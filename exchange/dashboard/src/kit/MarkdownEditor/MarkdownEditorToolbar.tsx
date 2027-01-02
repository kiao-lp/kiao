import React, { useState } from 'react';
import { Space, Dropdown } from 'antd';
import { CodeOutlined, EyeOutlined, AudioOutlined, AppstoreAddOutlined, ExportOutlined, FormOutlined } from '@ant-design/icons';
import { CodeZoomControl, type CodeZoomControlProps, IconButton, MARKDOWN_PREVIEW_ZOOM_LEVELS, ZoomControl } from '@kiao-dashboard-core';
import type { MarkdownEditorToolbarControlProps } from './useMarkdownEditorControls';
import { InsertMenu } from './InsertMenu';
import { SyncScrollToggle } from './SyncScrollToggle';
import { mermaidBlock } from './mermaidTemplates';
import { ExportModal } from './ExportModal';

export type MarkdownEditorToolbarProps = MarkdownEditorToolbarControlProps & {
    codeZoom?: CodeZoomControlProps;
    extra?: React.ReactNode;
    readOnly?: boolean;
};
export const MarkdownEditorToolbar: React.FC<MarkdownEditorToolbarProps> = ({
    editorRef,
    visual,
    setVisual,
    showSource,
    setShowSource,
    showPreview,
    setShowPreview,
    editorMode,
    setEditorMode,
    syncScroll,
    setSyncScroll,
    previewZoom,
    setPreviewZoom,
    codeZoom,
    extra,
    readOnly = false,
}) => {
    const classic = !readOnly && !visual;
    const isCodeMirror = editorMode === 'codemirror';
    const [insertOpen, setInsertOpen] = useState(false);
    const [inTable, setInTable] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);

    return (
        <Space size={2}>
            {extra}
            {!readOnly && (
                <IconButton
                    label="Visual editor"
                    tooltip={<><strong>Visual editor</strong>: {visual
                        ? 'Return to the source and preview panes.'
                        : 'Write and format text directly, without Markdown syntax.'}</>}
                    icon={<FormOutlined />}
                    aria-pressed={visual}
                    type={visual ? 'primary' : 'text'}
                    onClick={() => setVisual(!visual)}
                />
            )}
            {classic && isCodeMirror && (
                <>
                    <Dropdown
                        trigger={['click']}
                        open={insertOpen}
                        onOpenChange={(next) => {
                            if (next) {
                                setInTable(editorRef.current?.isCursorInTable() ?? false);
                            }
                            setInsertOpen(next);
                        }}
                        popupRender={() => (
                            <InsertMenu
                                inTable={inTable}
                                onInsertTable={(rows, cols) => editorRef.current?.insertTable(rows, cols)}
                                onInsertRow={() => editorRef.current?.insertRowBelow()}
                                onInsertColumn={() => editorRef.current?.insertColumnRight()}
                                onFormat={() => editorRef.current?.formatTables()}
                                onInsertDiagram={(body) => editorRef.current?.insertBlock(mermaidBlock(body))}
                                onClose={() => setInsertOpen(false)}
                            />
                        )}
                    >
                        <IconButton label="Insert" tooltip icon={<AppstoreAddOutlined />} />
                    </Dropdown>
                </>
            )}
            {classic && (
                <IconButton
                    label={isCodeMirror ? "Switch to Voice Editor" : "Switch to CodeMirror Editor"}
                    tooltip
                    icon={<AudioOutlined />}
                    style={{ color: !isCodeMirror ? 'var(--link)' : undefined, opacity: !isCodeMirror ? 1 : 0.5 }}
                    onClick={() => setEditorMode(isCodeMirror ? 'voice' : 'codemirror')}
                />
            )}
            <IconButton label="Export" tooltip icon={<ExportOutlined />} onClick={() => setExportOpen(true)} />
            <ExportModal
                open={exportOpen}
                onClose={() => setExportOpen(false)}
                onExportPdf={options => editorRef.current?.downloadPdf(options)}
                onExportDocx={theme => editorRef.current?.downloadDocx(theme) ?? Promise.resolve()}
            />
            {classic && (
                <>
                    <IconButton
                        label={showSource ? "Hide Editor" : "Show Editor"}
                        tooltip
                        icon={<CodeOutlined />}
                        disabled={showSource && !showPreview}
                        style={{ color: showSource ? 'var(--link)' : undefined, opacity: showSource ? 1 : 0.5 }}
                        onClick={() => setShowSource(!showSource)}
                    />
                    <IconButton
                        label={showPreview ? "Hide Preview" : "Show Preview"}
                        tooltip
                        icon={<EyeOutlined />}
                        disabled={showPreview && !showSource}
                        style={{ color: showPreview ? 'var(--link)' : undefined, opacity: showPreview ? 1 : 0.5 }}
                        onClick={() => setShowPreview(!showPreview)}
                    />
                </>
            )}
            {classic && showSource && codeZoom && <CodeZoomControl {...codeZoom} />}
            {(readOnly || (classic && showPreview)) && (
                <ZoomControl
                    label="Preview zoom"
                    zoom={previewZoom}
                    onZoomChange={setPreviewZoom}
                    zoomLevels={MARKDOWN_PREVIEW_ZOOM_LEVELS}
                    className="markdown-preview-zoom"
                />
            )}
            {classic && isCodeMirror && showSource && showPreview && (
                <SyncScrollToggle value={syncScroll} onChange={setSyncScroll} />
            )}
        </Space>
    );
};
