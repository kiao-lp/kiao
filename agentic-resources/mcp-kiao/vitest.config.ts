import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // Keep worker startup options independent of inherited properties.
        env: {},
        execArgv: [],
        include: ['src/**/*.test.ts'],
        environment: 'node',
    },
});
