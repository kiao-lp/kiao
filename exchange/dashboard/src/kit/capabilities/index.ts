// Capabilities pass through manifests, not imports. The registry is fixed before first render.
// Missing providers are normal; accessors return no-ops.

import React from 'react';
import {
    usePluginCapabilities, type PROFILE_TERMINAL_CAPABILITY, type ProfileTerminalContribution,
    type AREA_OVERLAY_CAPABILITY, type AreaOverlay,
} from '@kiao-dashboard-core';

export interface BoardHighlights {
    thickness: number;
    nodes: ReadonlySet<string>;
    paths: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface TagsCapability {
    /** Store colours, grey for unknown labels. */
    TagChips: React.FC<{ labels?: string[]; className?: string }>;
    /** Typed labels immediately join the store's list. */
    TagPicker: React.FC<{
        value: string[];
        onChange: (next: string[]) => void;
        className?: string;
        singleLine?: boolean;
        'aria-label'?: string;
        'data-testid'?: string;
    }>;
}

/** Register new names here and in the provider manifest. */
export interface Capabilities {
    'tags.ui': TagsCapability;
    'board.highlights': (slug: string) => BoardHighlights | null;
    [AREA_OVERLAY_CAPABILITY]: AreaOverlay;
    [PROFILE_TERMINAL_CAPABILITY]: ProfileTerminalContribution;
}

const NO_PROVIDERS: never[] = [];

/** All providers in assembly order; empty if none. */
export const useCapability = <K extends keyof Capabilities>(name: K): Capabilities[K][] =>
    (usePluginCapabilities()[name] as Capabilities[K][] | undefined) ?? NO_PROVIDERS;

const NoTags: React.FC<any> = () => null;
const ABSENT_TAGS: TagsCapability = { TagChips: NoTags, TagPicker: NoTags };

/** First provider in assembly order; both components render nothing if absent. */
export const useTagsUi = (): TagsCapability => useCapability('tags.ui')[0] ?? ABSENT_TAGS;

/** Gates surfaces consisting entirely of tags, such as the board filter row. */
export const useTagsAvailable = (): boolean => useCapability('tags.ui').length > 0;

const noHighlights = () => null;

/** The board keeps its normal selection and drawing when no provider is loaded. */
export const useBoardHighlights = (slug: string): BoardHighlights | null => {
    const useHighlights = useCapability('board.highlights')[0] ?? noHighlights;
    return useHighlights(slug);
};
