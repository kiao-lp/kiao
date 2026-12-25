/** AI tasks require agent, effort, permission and folder; Human tasks use only folder. */

import type { HarnessOption, HarnessOptionsEntry, HarnessProfileOffer } from 'kiao-worker';
import { dcmsLinkOf, storePathOf } from 'kiao-worker/utils';
import { hasContextReference } from './nodeContext';

export interface AgentSelection {
    agent?: string;
    harness?: string;
    profileId?: string;
    model?: string;
    effort?: string;
}

export interface AIDefaults extends AgentSelection {
    permission?: string;
}

export interface FlowNodeSettings extends AIDefaults {
    /** Task folder as a DCMS link or a context expression that supplies it. */
    folder?: string;
    /** Optional runner id: pinned nodes refuse execution on other runners; not required by isPlayable. */
    runner?: string;

    extra?: Record<string, string>;
}

/** Dropped files select their parent folder. */
export const droppedFolder = (path: string, isDirectory: boolean): string =>
    dcmsLinkOf(isDirectory ? path : path.slice(0, Math.max(path.lastIndexOf('/'), 0)));

export const AGENT_KEY = 'agent';
export const HARNESS_KEY = 'harness';
export const PROFILE_KEY = 'profileId';
export const MODEL_KEY = 'model';
export const EFFORT_KEY = 'effort';
export const PERMISSION_KEY = 'permission';
export const FOLDER_KEY = 'folder';
export const RUNNER_KEY = 'runner';

const REQUIRED_PLAY_SETTINGS = [
    [AGENT_KEY, 'Agent'],
    [EFFORT_KEY, 'Effort'],
    [PERMISSION_KEY, 'Permission mode'],
    [FOLDER_KEY, 'Task folder'],
] as const;

const TEXT_KEYS = [AGENT_KEY, HARNESS_KEY, PROFILE_KEY, MODEL_KEY, EFFORT_KEY, PERMISSION_KEY, FOLDER_KEY, RUNNER_KEY] as const;

type TextKey = typeof TEXT_KEYS[number];

export type SettingsChanges = Partial<Record<string, string | undefined>>;

export const readSettings = (raw: unknown): FlowNodeSettings => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const source = raw as Record<string, unknown>;
    const settings: FlowNodeSettings = {};
    for (const key of TEXT_KEYS) {
        const value = source[key];
        if (typeof value === 'string' && value.trim() !== '') settings[key] = value.trim();
    }
    if (source.extra && typeof source.extra === 'object' && !Array.isArray(source.extra)) {
        const entries = Object.entries(source.extra).filter((entry): entry is [string, string] =>
            typeof entry[1] === 'string');
        if (entries.length > 0) settings.extra = Object.fromEntries(entries);
    }
    return settings;
};

/** Empty settings are omitted from the document. */
export const noSettings = (settings: FlowNodeSettings): boolean =>
    TEXT_KEYS.every(key => !settings[key]) && !Object.keys(settings.extra ?? {}).length;

export const withSettings = (settings: FlowNodeSettings, changes: SettingsChanges): FlowNodeSettings => {
    const next: FlowNodeSettings = { ...settings };
    for (const [key, value] of Object.entries(changes)) {
        if (value === undefined || value === '') delete next[key as keyof FlowNodeSettings];
        else next[key as TextKey] = String(value);
    }
    return next;
};

/** Unattended turns need explicit choices for their cost, permissions and working directory. */
export const missingPlaySettings = (settings: FlowNodeSettings): string[] =>
    REQUIRED_PLAY_SETTINGS.filter(([key]) => !settings[key]).map(([, label]) => label);

export const isPlayable = (settings: FlowNodeSettings): boolean =>
    missingPlaySettings(settings).length === 0;

/** Service path without surrounding slashes; root is the empty string. */
export const normalizeFolder = (folder: string): string =>
    storePathOf(folder.trim().replace(/^\.?\/+/, '').replace(/\/+$/, '').replace(/^\.$/, ''));

/** Keep unset distinct from root. */
export const folderLink = (folder: string): string | undefined => {
    const written = folder.trim();
    if (hasContextReference(written)) return written;
    return written === '' ? undefined : dcmsLinkOf(normalizeFolder(written));
};

/** Call only for playable nodes: an unset folder is not a root fallback. */
export const settingsFolder = (settings: FlowNodeSettings): string => normalizeFolder(settings.folder ?? '');

/** Call only for playable nodes; no permission fallback. */
export const settingsPermission = (settings: FlowNodeSettings): string => settings.permission ?? '';

/** Call only for playable nodes; no agent fallback. */
export const settingsAgent = (settings: FlowNodeSettings): string => settings.agent ?? '';

/** Agent UUIDs are local to the store. Legacy harness IDs can travel between stores. */
export const isAgentId = (value: string): boolean =>
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
        .test(value.trim());

const PERMISSION_WORDS: Record<string, string> = {
    manual: 'manual',
    manualLive: 'live',
    bypassPermissions: 'bypass',
};

export const PERMISSION_MODE_HELP = new Map([
    ['manual', 'Waits for your approval before running tool calls that require permission.'],
    ['manualLive', 'Asks for approval. Unanswered requests are allowed when their countdown expires.'],
    ['auto', 'The harness automatically reviews eligible tool requests.'],
    ['bypassPermissions', 'The harness runs every tool call without asking.'],
]);

export const DEFAULT_PERMISSION_MODE_HELP = 'Choose how tool requests are approved.';

export const permissionModeHelp = (mode: string | undefined): string =>
    PERMISSION_MODE_HELP.get(mode ?? '') ?? DEFAULT_PERMISSION_MODE_HELP;

/** First camel-case word: acceptEdits becomes accept. */
const firstWord = (value: string): string =>
    value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_-]+/)[0].toLowerCase();

export const shortPermission = (permission: string): string =>
    PERMISSION_WORDS[permission] ?? firstWord(permission);

export const hasLegacyHarness = (settings: FlowNodeSettings): boolean =>
    !!settings.model && ['claude', 'codex', 'muse', 'pi', 'vibe', 'gemini'].includes(settings.agent ?? '');

export const profileForSelection = (own: HarnessOptionsEntry, profileId?: string): HarnessProfileOffer | undefined =>
    own.profiles?.find(one => one.id === (profileId || own.defaultProfileId));

/** Reasoning levels offered by the selected harness, profile and model. */
export const effortsForSelection = (own: HarnessOptionsEntry, profileId?: string, modelId?: string): HarnessOption[] => {
    const profile = profileForSelection(own, profileId);
    if (!profile) return own.models.find(one => one.value === (modelId || own.defaultModel))?.efforts ?? own.efforts;
    const model = profile.models.find(one => one.value === (modelId || profile.defaultModel));
    if (model) return model.efforts;
    return [...new Map(profile.models.flatMap(one => one.efforts)
        .map(one => [one.value, one])).values()];
};

/** A saved Vibe level can outlive the model catalogue. Leave the choice to the user. */
export const effortProblem = (harness: string, efforts: HarnessOption[], value?: string): string | undefined =>
    harness === 'vibe' && value && efforts.length > 0 && !efforts.some(option => option.value === value)
        ? `This model does not support “${value}”. Choose another reasoning effort.`
        : undefined;
