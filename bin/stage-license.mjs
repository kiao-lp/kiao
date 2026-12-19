// Ship the full license with distributions while keeping the source notice short.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const destination = process.argv[2];
if (!destination) throw new Error('Usage: node stage-license.mjs DESTINATION');

const url = 'https://www.apache.org/licenses/LICENSE-2.0.txt';
const digest = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';
const matches = bytes => createHash('sha256').update(bytes).digest('hex') === digest;

// Published checkouts already include the full text. Debian and Ubuntu also supply it.
let license;
for (const path of [new URL('../LICENSE', import.meta.url), '/usr/share/common-licenses/Apache-2.0']) {
    if (existsSync(path)) {
        const bytes = readFileSync(path);
        if (matches(bytes)) {
            license = bytes;
            break;
        }
    }
}
if (!license) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Fetching ${url} returned HTTP ${response.status}`);
    license = Buffer.from(await response.arrayBuffer());
    if (!matches(license)) throw new Error(`Unexpected SHA-256 for ${url}`);
}
mkdirSync(dirname(destination), { recursive: true });
writeFileSync(destination, license);
