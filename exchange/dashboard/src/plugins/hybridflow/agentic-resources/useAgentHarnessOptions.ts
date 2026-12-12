import { useMemo } from 'react';
import { useHarnessOptions } from '../useHarnessOptions';

export const HARNESS_HELP = 'Runs turns and provides model and permission options. Must be available on the runner.';

/** Agent definitions can use enabled harnesses that are still being set up locally. */
export const useAgentHarnessOptions = () => {
    const { harnesses: offered, enabledHarnesses, optionsFor } = useHarnessOptions();
    return useMemo(() => {
        const harnesses = enabledHarnesses ?? offered;
        const profilesFor = (harness: string) => optionsFor(harness).profiles ?? [];
        const needsProfile = (harness: string) => optionsFor(harness).profiles !== undefined ||
            (harness === 'pi' && harnesses.some(option => option.value === harness));
        const modelsFor = (harness: string, profileId?: string) => (profilesFor(harness).find(one => one.id === profileId)?.models ?? optionsFor(harness).models)
            .map(model => ({ value: model.value, label: model.label }));
        const harnessLabelOf = (harness: string) =>
            harnesses.find(entry => entry.value === harness)?.label ?? harness;
        return { harnesses, modelsFor, harnessLabelOf, profilesFor, needsProfile };
    }, [offered, enabledHarnesses, optionsFor]);
};
