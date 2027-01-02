import React from 'react';
import { CodeMirrorJsonEditor } from '@kiao-dashboard-kit/code-editor';

export interface GraphCodeEditorProps {
    value: string;
    onChange?: (value: string) => void;
    fontScale?: number;
}

export const GraphCodeEditor: React.FC<GraphCodeEditorProps> = ({ value, onChange, fontScale }) => (
    <div className="graph-code-editor">
        <CodeMirrorJsonEditor
            value={value}
            onChange={value => onChange?.(value)}
            fontScale={fontScale}
        />
    </div>
);
