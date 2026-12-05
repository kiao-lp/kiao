import { lazyComponent } from '../react/lazyComponent';

export const SvgRenderer = lazyComponent(() =>
    import('./SvgRenderer').then(module => ({ default: module.SvgRenderer })));
