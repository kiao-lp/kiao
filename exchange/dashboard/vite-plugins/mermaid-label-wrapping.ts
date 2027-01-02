import type { Plugin } from 'vite';

// Mermaid 12.4.0 decides whether to wrap HTML labels before sizing the SVG.
// Fractional display scales can put the measured width just either side of max-width.
export function mermaidLabelWrapping(): Plugin {
    let applied = false;
    const patch = {
        name: 'kiao:mermaid-label-wrapping',
        transform: {
            filter: {
                id: /\/mermaid\/dist\/chunks\/mermaid\.core\//,
                code: /function addHtmlSpan\(/,
            },
            handler(code: string) {
                const condition = 'bbox.width === width';
                if (!code.includes(condition)) return;
                applied = true;
                return code.replace(condition, 'Math.abs(bbox.width - width) < 0.05');
            },
        },
    };

    return {
        ...patch,
        // Vite prebundles dependencies separately from application modules in dev.
        config: () => ({ optimizeDeps: { rolldownOptions: { plugins: [patch] } } }),
        generateBundle() {
            if (!applied) this.error('Mermaid label measurement changed. Review or remove the wrapping patch.');
        },
    };
}
