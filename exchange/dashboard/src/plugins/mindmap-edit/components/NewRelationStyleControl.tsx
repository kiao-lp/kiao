import React from 'react';
import { FormatPainterOutlined } from '@ant-design/icons';
import { IconButton, useSelectionContext } from '@kiao-dashboard-core';

import { useMindmapStateContext } from '../state';
import { useApplyRelationStyleToSelection } from '../hooks/useRelation';
import { bodyWidthOptions, newRelationBodyOptions, relationColorOptions } from '../lib/relation-style-options';
import { MindmapStyleSelect } from './MindmapStyleSelect';

/** Defaults for the body shape, width and colour of new relations. */
export const NewRelationStyleControl: React.FC = () => {
    const { newRelationStyle, patchNewRelationStyle } = useMindmapStateContext();
    const [selection] = useSelectionContext();
    const applyStyleToSelection = useApplyRelationStyleToSelection();

    return (
        <div className="mindmap-toolbar-group" role="group" aria-label="New relation style">
            <MindmapStyleSelect
                name="Body of a new relation"
                value={newRelationStyle.body}
                options={newRelationBodyOptions}
                onChange={(body) => patchNewRelationStyle({ body })}
            />
            {newRelationStyle.body !== 'line' && <MindmapStyleSelect
                name="Body width of a new relation"
                value={newRelationStyle.width}
                options={bodyWidthOptions}
                onChange={(width: number) => patchNewRelationStyle({ width })}
            />}
            <MindmapStyleSelect
                name="Colour of a new relation"
                palette
                value={newRelationStyle.color}
                options={relationColorOptions}
                onChange={(color) => patchNewRelationStyle({ color })}
            />
            <IconButton
                label="Apply this style to the selected relations"
                icon={<FormatPainterOutlined />}
                tooltip={<strong>Apply relation style</strong>}
                disabled={selection.length === 0}
                onClick={applyStyleToSelection}
            />
        </div>
    );
};
