import React, { useCallback, useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { vscodeDark, vscodeLight } from '@uiw/codemirror-theme-vscode';
import { themeMode } from 'kiao-style';
import { useTheme } from '../theme/ThemeContext';
import './CodeMirrorEditor.css';

export interface CodeMirrorEditorProps {
    value: string;
    onChange?: (value: string) => void;
    /** Called when the editor view is created after the host mounts. */
    onEditor?: (view: EditorView) => void;
    /** Keep extensions stable between renders to avoid reconfiguring the editor. */
    extensions?: Extension;
    className?: string;
    style?: React.CSSProperties;
    /** Multiplier for the theme's editor font size. */
    fontScale?: number;
    height?: string;
    minHeight?: string;
    maxHeight?: string;
    placeholder?: string;
    autoFocus?: boolean;
    readOnly?: boolean;
    lineNumbers?: boolean;
    brackets?: boolean;
    autocompletion?: boolean;
}

const surface = [
    EditorView.lineWrapping,
    Prec.highest(EditorView.theme({
        '&': {
            fontSize: 'calc(var(--editor-font-size) * var(--editor-font-scale, 1))',
            backgroundColor: 'var(--input-bg)',
        },
        '.cm-scroller': { fontFamily: 'var(--editor-font-family)', overflow: 'auto' },
        '.cm-gutters': { backgroundColor: 'var(--input-bg)' },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--editor-active-line-bg)' },
        '.cm-content': { color: 'var(--text)', caretColor: 'var(--link)' },
        '.cm-line': { color: 'var(--text)' },
        '.cm-gutterElement': { color: 'var(--editor-gutter-ink)' },
    })),
];

export function CodeMirrorEditor({
    onChange, onEditor, extensions, className, style, fontScale, height = '100%',
    lineNumbers = true, brackets = true, autocompletion = false, ...props
}: CodeMirrorEditorProps) {
    const { theme } = useTheme();
    const handleChange = useCallback((value: string) => onChange?.(value), [onChange]);
    const editorExtensions = useMemo(() => {
        const configured = extensions ? [extensions, surface] : surface;
        if (fontScale === undefined) return configured;
        // Updating the editor's attributes lets CodeMirror remeasure and anchor the view.
        return [...configured, EditorView.editorAttributes.of({ style: `--editor-font-scale: ${fontScale}` })];
    }, [extensions, fontScale]);
    const basicSetup = useMemo(() => ({
        lineNumbers,
        foldGutter: lineNumbers,
        highlightActiveLineGutter: lineNumbers,
        highlightActiveLine: lineNumbers,
        bracketMatching: brackets,
        closeBrackets: brackets,
        autocompletion,
    }), [lineNumbers, brackets, autocompletion]);

    return (
        <CodeMirror
            {...props}
            className={className ? `codemirror-editor ${className}` : 'codemirror-editor'}
            height={height}
            style={{ height, ...style }}
            onChange={onChange && handleChange}
            onCreateEditor={onEditor && (view => onEditor(view))}
            extensions={editorExtensions}
            basicSetup={basicSetup}
            theme={themeMode(theme) === 'light' ? vscodeLight : vscodeDark}
        />
    );
}
