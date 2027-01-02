import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const guard = require.resolve('./kiao-node-check.cjs');

test.each([
    ['22.18.0', true, false], ['22.19.0', true, true],
    ['23.7.0', true, false], ['23.8.0', true, true],
    ['24.0.0', false, false], ['24.0.0', true, true],
])('checks Node %s with Zstandard %s', (version, zstd, accepted) => {
    const zlib = require('node:zlib');
    const original = Object.getOwnPropertyDescriptor(process.versions, 'node');
    const decompress = Object.getOwnPropertyDescriptor(zlib, 'createZstdDecompress');
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit'); });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        Object.defineProperty(process.versions, 'node', { value: version });
        Object.defineProperty(zlib, 'createZstdDecompress', { value: zstd ? vi.fn() : undefined });
        delete require.cache[guard];
        if (accepted) {
            require(guard);
            expect(exit).not.toHaveBeenCalled();
            expect(error).not.toHaveBeenCalled();
        } else {
            expect(() => require(guard)).toThrow('exit');
            expect(exit).toHaveBeenCalledExactlyOnceWith(1);
            expect(error).toHaveBeenCalledWith(expect.stringContaining('Zstandard decompression'));
        }
    } finally {
        Object.defineProperty(process.versions, 'node', original);
        Object.defineProperty(zlib, 'createZstdDecompress', decompress);
        vi.restoreAllMocks();
    }
});
