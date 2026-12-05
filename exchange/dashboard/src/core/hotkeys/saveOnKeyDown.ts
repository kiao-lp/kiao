import type { KeyboardEvent } from 'react';

export function saveOnKeyDown(event: KeyboardEvent, save: () => void) {
    if (event.defaultPrevented || event.key !== 's' || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;

    event.preventDefault();
    save();
}
