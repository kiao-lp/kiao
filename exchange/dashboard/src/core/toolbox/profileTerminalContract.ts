import type { ComponentType } from 'react';
import type { ContainerProfileEntry } from 'kiao-worker';

export const PROFILE_TERMINAL_CAPABILITY = 'terminals.profileAction';
export type ProfileTerminalContribution = ComponentType<{ entry: ContainerProfileEntry; disabled: boolean }>;
