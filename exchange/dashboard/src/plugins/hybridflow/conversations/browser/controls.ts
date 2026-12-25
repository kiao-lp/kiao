const candidates = [
    'button', 'a[href]', 'input', 'textarea', 'summary',
    ...['button', 'link', 'tab', 'switch', 'checkbox', 'radio', 'menuitem', 'option', 'treeitem', 'combobox']
        .map(role => `[role="${role}"]`),
].join(',');
const excluded = [
    '[data-browser-private]', '[hidden]', '[inert]', '[aria-hidden="true"]', '[contenteditable]',
    '.chat-prompt', '.chat-pane', '.cm-editor', '.xterm', '.ant-tooltip', '.ant-notification',
].join(',');
const sensitive = /password|passphrase|credential|secret|token|api[- _]?key|one[- _]?time|cc-|mot de passe|private[- _]?key/i;
const limit = 120;
// Leave room for the envelope and viewport in the worker's 64 KiB reply limit.
const maxControlBytes = 60 * 1024;
type Field = HTMLInputElement | HTMLTextAreaElement;

export interface Control {
    element: HTMLElement;
    name: string;
    role: string;
    disabled: boolean;
    editable: boolean;
    checked?: string;
    selected?: string;
    expanded?: string;
    pressed?: string;
}

function isField(element: HTMLElement): element is Field {
    return element instanceof HTMLTextAreaElement ||
        (element instanceof HTMLInputElement && ['search', 'text'].includes(element.type));
}

function labelText(source: HTMLElement | null | undefined): string | undefined {
    if (!source || source.closest(excluded) ||
        source.querySelector('[data-browser-private],textarea,[contenteditable],.chat-pane,.cm-editor,.xterm')) return;
    if (source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement) return;
    return source.innerText;
}

function label(element: HTMLElement): string {
    const explicit = element.getAttribute('aria-label');
    const labelled = element.getAttribute('aria-labelledby')?.split(/\s+/)
        .map(id => labelText(document.getElementById(id))).join(' ');
    const fallback = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? labelText(element.labels?.[0]) || element.placeholder
        : labelText(element);
    return (explicit || labelled || fallback || '').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function describe(element: HTMLElement): Control | undefined {
    if (!element.isConnected || !element.matches(candidates) || element.closest(excluded)) return;
    if (element instanceof HTMLInputElement && !['text', 'search', 'checkbox', 'radio'].includes(element.type)) return;
    if (element instanceof HTMLAnchorElement && (element.origin !== location.origin || element.target || element.hasAttribute('download'))) return;
    if (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (!box.width || !box.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !element.contains(hit) || hit.closest(candidates) !== element) return;
    const name = label(element);
    if (!name || sensitive.test([name, element.id, element.getAttribute('name'), element.getAttribute('autocomplete')].join(' '))) return;
    const role = element.getAttribute('role') || (isField(element) ? 'textbox' : element instanceof HTMLAnchorElement ? 'link'
        : element instanceof HTMLInputElement ? element.type : 'button');
    const disabled = !!element.closest(':disabled,[aria-disabled="true"]');
    return {
        name, role, element, disabled,
        editable: isField(element) && !element.readOnly && !disabled && role !== 'combobox',
        checked: element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)
            ? String(element.checked) : element.getAttribute('aria-checked') ?? undefined,
        selected: element.getAttribute('aria-selected') ?? undefined,
        expanded: element.getAttribute('aria-expanded') ?? undefined,
        pressed: element.getAttribute('aria-pressed') ?? undefined,
    };
}

// References name live elements in this tab. No page HTML, input values or selectors cross the socket.
export class Controls {
    private readonly targets = new Map<string, Control>();
    private next = 0;

    observe(): string {
        this.targets.clear();
        const controls = [];
        const encoder = new TextEncoder();
        let bytes = 0;
        let truncated = false;
        for (const element of document.querySelectorAll<HTMLElement>(candidates)) {
            const control = describe(element);
            if (!control) continue;
            if (controls.length >= limit) { truncated = true; break; }
            const id = 'c' + ++this.next;
            const { element: _, ...description } = control;
            const box = element.getBoundingClientRect();
            const row = { id, ...description, x: Math.round(box.left), y: Math.round(box.top) };
            bytes += encoder.encode(JSON.stringify(row)).length + 1;
            if (bytes > maxControlBytes) { truncated = true; break; }
            this.targets.set(id, control);
            controls.push(row);
        }
        return JSON.stringify({ width: innerWidth, height: innerHeight, controls, truncated });
    }

    resolve(id: string): Control {
        const target = this.targets.get(id);
        const current = target && describe(target.element);
        if (!target || !current || (Object.keys(target) as (keyof Control)[]).some(key => current[key] !== target[key])) {
            throw new Error('The control changed or is no longer visible. Observe again.');
        }
        return current;
    }
}

export function replaceText(control: Control, text: string) {
    const field = control.element;
    if (!control.editable || !isField(field) || (field.maxLength >= 0 && text.length > field.maxLength)
        || (field instanceof HTMLInputElement && /[\r\n]/.test(text))) {
        throw new Error('This field cannot accept that text.');
    }
    // Use the native setter so React observes the same input event as a human edit.
    const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!set) throw new Error('This field cannot be edited.');
    set.call(field, text);
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
    if (field.value !== text) throw new Error('The field did not accept the replacement.');
}
