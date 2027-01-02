import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';

afterEach(() => { vi.unstubAllEnvs(); });

it.each([
    ['http://012.0.0.1:8080', 'http://10.0.0.1:8080/'],
    ['http://127.0.0.1:8080', 'http://127.0.0.1:8080/'],
    ['http://[::1]:8080', 'http://[::1]:8080/'],
    ['https://worker.example.com/api', 'https://worker.example.com/api'],
])('uses the HTTP client’s canonical worker URL for %s', (input, expected) => {
    vi.stubEnv('WORKER_URL', input);
    expect(loadConfig().workerUrl).toBe(expected);
});

it('rejects invalid octal IPv4 before starting the server', () => {
    vi.stubEnv('WORKER_URL', 'http://127.0.0.08:8080');
    expect(loadConfig).toThrow(/Invalid URL/);
});
