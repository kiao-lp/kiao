import { basename } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export const excerpt = text => stripVTControlCharacters(text).trim().split(/\r\n?|\n/)
    .slice(0, 12).map(line => line.slice(0, 300)).join('\n');

export function firstFailure(test) {
    const results = test.results ?? [];
    const first = results.find(result => result.status !== 'skipped' && result.status !== (test.expectedStatus ?? 'passed'));
    // A timeout and the locator that timed out can be separate errors on the same attempt.
    const location = first?.errors?.find(error => error.location)?.location ?? first?.errorLocation;
    const messages = first?.errors?.map(error => error.message).filter(Boolean).join('\n');
    return {
        attempts: results.map(result => result.status),
        location: location && `${basename(location.file)}:${location.line}:${location.column}`,
        message: excerpt(messages || first?.error?.message || ''),
    };
}
