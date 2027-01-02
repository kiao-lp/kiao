
export type { FileDto } from './files/service';
export type { FileLabelCmp, MainViewCmp, FileBasedPlugin, DashboardPlugin, ToolBarDeclaration, ToolsMenuItemDeclaration } from './extensibility/FileBasedPlugin';
export { stackPanelItem } from './extensibility/FileBasedPlugin';
export { lazyComponent } from './ui-foundation/react/lazyComponent';

export { extractFileNameFn, extractName, parentPath } from './files/service';
export { SOURCE_FILE_EXTENSIONS, sourceFileType } from './files/service/textFiles';
export { Clipboard } from './ui-foundation';
export { markInternalNavigation, internalReload } from './navigation/internal-navigation';
// Store internal links bare; resolve against the app mount point for display.
// Use these helpers whenever writing or rendering document links.
export { encodedDcmsLinkOf, internalPathOf, normalizeDocumentLink, resolveInternalLink } from './navigation/internal-links';
export { storedLinkOf, toStoredLink } from './navigation/internal-links';

// Reusable UI lives in ui-foundation; Dashboard preference adapters live in dashboard-ui.
export { VoiceInput, VoiceInputButton, VoiceTextArea } from './ui-foundation/voice-input';
export type { VoiceInputProps, VoiceInputButtonProps, VoiceTextAreaProps } from './ui-foundation/voice-input';
export { useVoiceInput } from './ui-foundation/voice-input/VoiceInputContext';
export { VoiceInputPreferences as VoiceInputProvider } from './dashboard-ui/preferences/VoiceInputPreferences';
export { CodeMirrorTextEditor } from './ui-foundation/code-editor/LazyCodeMirrorTextEditor';
export { TextComparison } from './ui-foundation/code-editor/LazyTextComparison';
export type { TextComparisonProps, TextComparisonHandle, TextComparisonNavigation } from './ui-foundation/code-editor/TextComparison';
export { editorScrollDelta, editorTopLine } from './ui-foundation/code-editor/editorScroll';
export { LanguageFlag, LanguageFlag as KiaoFlag } from './ui-foundation/language/LanguageFlag';
export { Tooltip, TOOLTIP_STILL_SECONDS } from './ui-foundation/feedback/Tooltip';
export type { AppTooltipProps } from './ui-foundation/feedback/Tooltip';
export { message } from './ui-foundation/feedback/message';
export { notification } from './ui-foundation/feedback/notification';
export { useTheme } from './ui-foundation/theme/ThemeContext';
export type { Theme } from './ui-foundation/theme/ThemeContext';


export { useFileBrowsingPersistenceContext } from './files/core/FileBrowsingPersistence-ctx';
// Runtime feature gates, including partial plugin dependencies; also passed to isEnabled.
export { useDashboardConfig } from './config/DashboardConfig-ctx';
export type { DashboardConfig } from './config/DashboardConfig-ctx';
export { loadTaskDescriptionFooter } from './config/userConfiguration';
export { useWorkerClient } from './files/service/ui';
export { createFileClient, type FileSource } from './files/service/workerClient';
export { TOOLBOX_CHANGED_EVENT, CONTAINER_PROFILES_CHANGED_EVENT } from './toolbox/events';
export { TOOLBOX_PANEL_TITLE, TOOLBOX_TAB_ID } from './toolbox/panelIds';
export { useAuthenticatedFileUrl } from './files/service';
// Returns undefined in builds without security.
export { useAuthToken } from './auth/authToken';
export { useRefreshFileList, useCurrentFileListContext } from './files/core/CurrentFileList-ctx';
export { useFileSearchContext } from './files/core/FileSearch-ctx';
export { FileWriteQueue } from './files/disk-sync/FileWriteQueue';
export { useJsonListFile } from './files/disk-sync/useJsonListFile';
// Reads, debounce-saves edits, and follows disk changes using the plugin codec.
export { useDocumentFileSync } from './files/disk-sync/useDocumentFileSync';
export type { DocumentFileSync, DocumentCodec } from './files/disk-sync/useDocumentFileSync';
export { useTextFileSync } from './files/disk-sync/useTextFileSync';
export type { TextFileSync } from './files/disk-sync/useTextFileSync';

// View state persists per file, per folder or globally (see view-state/viewStateModel.ts).
export {
    useFileCodeZoom, useFileViewState, useFolderViewState, useGlobalViewState,
} from './view-state';
export type { ScopeUpdater } from './view-state';

// WICG text-directive grammar with an app-readable #text= delimiter.
// See text-fragment/textDirective.ts for client-rendering and delimiter constraints.
export { useTextFragment, PassageContextMenu, parseTextFragment, textFragmentOf, linkToPassage } from './text-fragment';
export type { TextFragmentState, PassageContextMenuProps, TextDirective } from './text-fragment';


// Plugins declare menu entries; core renders them.
export { useCreationCommand, useCreationCommandList } from './files/creation/useCreationCommand';
export type { CreationCommandDescriptor, CreationContext } from './files/creation/CreationCommandRegistry';
export { useContextMenuItems } from './files/context-menu/useContextMenuItems';
export type { ContextMenuItemDescriptor, ContextMenuContext, PointedFileInfo } from './files/context-menu/ContextMenuRegistry';
export { useNavigation } from './files/navigation/NavigationModel';
export type { NavigationModelApi } from './files/navigation/NavigationModel';

export { usePluginHotkeys } from './hotkeys/usePluginHotkeys';
export { saveOnKeyDown } from './hotkeys/saveOnKeyDown';
export type { HotkeyDescriptor, CommandContext } from './hotkeys/HotkeyRegistry';
export { useSelectionContext, useIsSelected, useElementSelection, Selectable } from './ui-foundation/interactions/selection';
export { useSingleTargetElement, useCleanSelectionAndPointing } from './ui-foundation/interactions/selectionTarget';
export { dispatchContextMenuAt, useIsCoarsePointer, useLongPress } from './ui-foundation/interactions/useLongPress';
// Spread zoomable onto elements to enable Ctrl-click zoom and its tab-strip control.
export { useZoomTarget, useZoomTargetOptional, zoomable, MIN_ZOOM, MAX_ZOOM } from './ui-foundation/zoom';
export { ContextMenu } from './ui-foundation/interactions/ContextMenu';
export { CardSurface } from './ui-foundation/interactions/CardSurface';
export type { ContextMenuPoint } from './ui-foundation/interactions/ContextMenu';
// Placement settings for plugins that use Ant Design's Dropdown directly.
export { KEEP_MENU_IN_VIEWPORT } from './ui-foundation/interactions/menuPlacement';
export { useRenameTarget } from './files/selection/RenameTarget-ctx';
export { useFileSelection } from './files/selection/SelectionModel-ctx';
// markdownLinkDrop is for CodeMirror; markdownLinkDropHandlers is for textarea.
export { holdsMarkdownLinks, readMarkdownLinks, writeDraggedLink, holdsDraggedFiles, markdownLinkOf, markdownLinksOf, readDraggedFiles, writeDraggedFiles } from './files/dnd/dragPaths';
export type { DraggedFile } from './files/dnd/dragPaths';
export { markdownLinkDrop, markdownLinkDropHandlers } from './files/dnd/markdownLinkDrop';
export { useFileDrop, useFilesDrop } from './files/dnd/useFileDrop';
export type { FileDrop, FileDropProps } from './files/dnd/useFileDrop';
export { RevealInTreeButton } from './files/nav-bar/RevealInTreeButton';
export { useRevealInTree } from './files/nav-bar/RevealInTree-ctx';
export { FileTree, type FileTreeProps } from './files/nav-bar/FileTree';

// Host panels own their contracts. The kit types capabilities shared between plugins.
export { usePluginCapabilities } from './extensibility/PluginList-ctx';
export { HARNESS_USAGE_CAPABILITY, USAGE_TAB_ID, type HarnessUsageContribution } from './dashboard-ui/usage/usageTabContract';
export { PROFILE_TERMINAL_CAPABILITY, type ProfileTerminalContribution } from './toolbox/profileTerminalContract';

export * from './markdown';
export { ConfiguredMarkdown } from './markdown/ConfiguredMarkdown';
export { MarkdownTableResizers } from './markdown/components/MarkdownTableResizers';
export { MARKDOWN_COLUMN_HANDLE_SELECTOR, MARKDOWN_TABLE_CONTROLS_SELECTOR } from './markdown/lib/tableColumns';
export { anchorAtTop, restoreAnchor, usePreviewZoomAnchor } from './markdown/previewAnchor';
export { READING_ZOOM_LEVELS as MARKDOWN_PREVIEW_ZOOM_LEVELS } from './ui-foundation/zoom/ZoomControl';
export type { PreviewAnchor } from './markdown/previewAnchor';

export { LayoutContent } from './dashboard-ui/layout/LayoutContent';
// Dialog container covering only the document area.
export { useDocumentArea } from './dashboard-ui/documents/DocumentArea-ctx';
// Panels overlay their host tab without blocking chrome; confirmations remain modals.
export { CentralPanelControls, CentralStackProvider, CentralStackView, useCentralPanelTitle, useCentralStack } from './dashboard-ui/documents/CentralStack-ctx';
export { ManualTopicsMenu } from './user-manual/ManualTopicsMenu';
export type { ManualTopic } from './user-manual/manualNavigation';
export type { CentralPanel } from './dashboard-ui/documents/CentralStack-ctx';
export { TopBanner } from './dashboard-ui/application-controls/ApplicationControls';
export { ToolPanelLink } from './dashboard-ui/application-controls/ToolsMenu-ctx';
export { HarnessConfigurationButton } from './toolbox/HarnessConfigurationButton';

// Plugins declare toolBars; users choose placement globally per screen size via the Show menu.
// showTab reveals a panel, or the document itself via DOCUMENT_TAB_ID.
export { useToolBars, useToolBarsOptional } from './dashboard-ui/toolbars/ToolBars-ctx';
export type { ToolBarTab } from './dashboard-ui/toolbars/ToolBars-ctx';
export type { BarId, BarSide, BarSpec } from './dashboard-ui/toolbars/barsModel';
export { CENTER_BAR_ID, CENTER_2_BAR_ID } from './dashboard-ui/toolbars/barsModel';
export { AREA_OVERLAY_CAPABILITY, type AreaOverlay, type OverlayArea } from './dashboard-ui/toolbars/AreaOverlays';
export { DOCUMENT_TAB_ID } from './dashboard-ui/documents/DocumentContent-ctx';
export { useEmbeddedDocument } from './dashboard-ui/documents/EmbeddedDocument-ctx';
export { SECONDARY_DOCUMENT_TAB_ID, useSecondaryDocument } from './dashboard-ui/documents/secondary';
export type { SecondaryDocumentValue } from './dashboard-ui/documents/secondary';

export { SplitRow } from './dashboard-ui/preferences/PersistentSplitRow';
export type { SplitRowProps } from './dashboard-ui/preferences/PersistentSplitRow';
export type { SplitPart } from './ui-foundation/layout';

// Non-store pages claim a URL prefix; the plugin owns everything beneath it.
export { useAppRoute, useAppRoutes, matchAppRoute, usePageNavigationKey } from './app-routes';
export type { AppRouteDeclaration, AppRouteMatch } from './app-routes';

export {
    AsyncList, CardList, CardListItem, ErrorBoundary, InProgressFeedback, LanguageSelect, ConfirmModal, ConfirmationDialog, useConfirmation, KeyValueMapEditor,
    FormField, FormFields, CommitInput, NameDialog, VerticalBar, BlockFrame, AsyncImage, ImagePreview, PageNavigation, HighlightedText, UnicodeKeyboard,
    CopyButton, CopyTextButton, CopyHtmlButton, CopySvgButton,
    CodeMirrorEditor, CodeMirrorCodeEditor, CodeMirrorJsonEditor, jsonSchemaExtensions,
    JSON_SCHEMA_DRAFT_2020_12, JSON_SCHEMA_META_SCHEMA,
    ReorderableList, ReorderHandle, useReorderable, moveInArray, indexForSlot, slotAt,
    ROW_CLASS_DRAGGING, ROW_CLASS_DROP_BEFORE, ROW_CLASS_DROP_AFTER,
    useStickToBottom, useMouseOverViewport, languages, LANGUAGE_NAMES,
    READING_ZOOM_LEVELS, ZoomControl, CodeZoomControl, ZoomSurface, useZoom, clampSurfaceZoom, stepSurfaceZoom,
    StyleInjector, IconButton, IconRadioGroup, ToolbarButton,
    DiagramToolbar,
    IconCopy, IconPaste, IconCopyFile, IconPasteFile, IconRefresh, IconDownload,
    IconZoomIn, IconZoomOut, IconCheck, IconFitToContent, IconNormalize,
    IconPicture, IconFile, IconSun, IconMoon, IconPlay,
} from './ui-foundation';
export type {
    CodeMirrorEditorProps, CodeMirrorCodeEditorRef, CodeMirrorCodeEditorProps,
    CodeMirrorJsonEditorRef, CodeMirrorJsonEditorProps, JsonSchema,
    Reorderable, ReorderableOptions, ReorderHandleProps, ReorderRowProps,
    StickToBottom, UseZoomOptions, CodeZoomControlProps, StyleInjectorProps, IconButtonProps, ToolbarButtonProps,
    DiagramView,
} from './ui-foundation';
export { ChatLoginPanel } from './credentials/ChatLoginPanel';
export { ChatSignIn } from './credentials/ChatSignIn';
