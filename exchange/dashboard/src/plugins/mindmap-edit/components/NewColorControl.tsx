import React from 'react';
import { useMindmapStateContext } from '../state';
import {
    NewColor, NewColorSwatch, newColorOptions, noteStyleInColor, relationStyleInColor, sharedNewColor
} from '../lib/new-color';
import { MindmapStyleSelect } from './MindmapStyleSelect';

/** Sets the note border, note fill and relation colour together. */
export const NewColorControl: React.FC = () => {
    const {
        newNoteStyle, patchNewNoteStyle, newRelationStyle, patchNewRelationStyle
    } = useMindmapStateContext();

    const pickColor = (color: NewColor) => {
        patchNewNoteStyle(noteStyleInColor(color));
        patchNewRelationStyle(relationStyleInColor(color));
    };

    const shared = sharedNewColor(newNoteStyle, newRelationStyle);

    return (
        <MindmapStyleSelect
            name="Shared drawing colour"
            palette
            value={shared ?? undefined}
            placeholder={<NewColorSwatch
                borderColor={newNoteStyle.borderColor}
                background={newNoteStyle.background}
                relation={newRelationStyle.color} />}
            options={newColorOptions}
            onChange={pickColor}
        />
    );
};
