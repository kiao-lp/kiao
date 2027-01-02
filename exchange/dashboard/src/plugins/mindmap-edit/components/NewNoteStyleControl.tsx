import React from 'react';
import { FormatPainterOutlined } from '@ant-design/icons';
import { IconButton, useSelectionContext } from '@kiao-dashboard-core';

import { useMindmapStateContext } from '../state';
import { useApplyStyleToSelection } from '../hooks/useNote';
import {
    backgroundOptions, borderColorOptions, edgeOptions, fontSizeOptions, shapeOptions
} from '../lib/note-style-options';
import { MindmapStyleSelect } from './MindmapStyleSelect';

/** The style the next note will be made with — text size, shape, border weight, border colour. */
export const NewNoteStyleControl: React.FC = () => {
    const { newNoteStyle, patchNewNoteStyle } = useMindmapStateContext();
    const [selection] = useSelectionContext();
    const applyStyleToSelection = useApplyStyleToSelection();

    return (
        <div className="mindmap-toolbar-group" role="group" aria-label="New note style">
            <MindmapStyleSelect
                name="Text size of a new note"
                value={newNoteStyle.fontSize}
                options={fontSizeOptions}
                onChange={(fontSize) => patchNewNoteStyle({ fontSize })}
            />
            <MindmapStyleSelect
                name="Shape of a new note"
                value={newNoteStyle.shape}
                options={shapeOptions}
                onChange={(shape) => patchNewNoteStyle({ shape })}
            />
            <MindmapStyleSelect
                name="Border weight of a new note"
                value={newNoteStyle.edge}
                options={edgeOptions}
                onChange={(edge) => patchNewNoteStyle({ edge })}
            />
            <MindmapStyleSelect
                name="Border colour of a new note"
                palette
                value={newNoteStyle.borderColor}
                options={borderColorOptions}
                onChange={(borderColor) => patchNewNoteStyle({ borderColor })}
            />
            <MindmapStyleSelect
                name="Background colour of a new note"
                palette
                value={newNoteStyle.background}
                options={backgroundOptions}
                onChange={(background) => patchNewNoteStyle({ background })}
            />
            <IconButton
                label="Apply this style to the selected notes"
                icon={<FormatPainterOutlined />}
                tooltip={<strong>Apply note style</strong>}
                disabled={selection.length === 0}
                onClick={applyStyleToSelection}
            />
        </div>
    );
};
