import type { BrowserCommand, BrowserEvent, BrowserShareRef, HarnessClientMessage, HarnessServerMessage } from 'kiao-worker';
import { Controls, replaceText, type Control } from './controls';

type Request = Extract<BrowserEvent, { type: 'browser_request' }>;
export interface Step {
    request: Request;
    target?: Control;
    expires: number;
}

interface Snapshot {
    available: boolean;
    conversationId?: string;
    active?: boolean;
    paused?: boolean;
    step?: Step;
    notice?: string;
}

// Exactly one share per tab, never persisted. The socket owns cancellation, including during a React render.
export class BrowserShare {
    private state: Snapshot = { available: false };
    private listeners = new Set<() => void>();
    private controls = new Controls();
    private ref?: BrowserShareRef;
    private turnId?: string;
    private timer?: ReturnType<typeof setTimeout>;
    private initialValue?: string;

    constructor(private readonly send: (command: BrowserCommand) => boolean) {}

    snapshot = () => this.state;
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    private update(state: Snapshot) {
        this.state = state;
        this.listeners.forEach(listener => listener());
    }

    arm(conversationId: string) {
        if (!this.state.available || this.state.conversationId || document.hidden) return;
        this.update({ available: true, conversationId });
    }

    stop = () => {
        if (this.ref) this.send({ ...this.ref, type: 'browser_revoke' });
        this.clear(this.state.available);
    };

    private clear(available: boolean) {
        clearTimeout(this.timer);
        this.ref = this.turnId = this.initialValue = undefined;
        this.controls = new Controls();
        this.update({ available });
    }

    disconnect() { this.clear(false); }

    outgoing(msg: HarnessClientMessage): HarnessClientMessage {
        if (!this.state.conversationId || !('conversationId' in msg) || msg.conversationId !== this.state.conversationId) return msg;
        if (msg.type === 'stop') this.stop();
        if (msg.type !== 'prompt' || this.ref || msg.resumeRunId || msg.prompt.trim() === '/compact') return msg;
        if (document.hidden) { this.stop(); return msg; }
        const browserShareId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
        this.ref = { conversationId: msg.conversationId, browserShareId };
        this.update({ ...this.state, active: true });
        return { ...msg, browserShareId };
    }

    receive(msg: HarnessServerMessage) {
        if (msg.type === 'hello') { this.clear(!!msg.browserSharing); return; }
        if (!this.ref || !('conversationId' in msg) || msg.conversationId !== this.ref.conversationId) return;
        if (msg.type === 'error' && (!this.turnId || (msg.code === 'spawn_failed' && (!msg.turnId || msg.turnId === this.turnId)))) {
            this.stop();
            return;
        }
        if (!('turnId' in msg) || (this.turnId && msg.turnId !== this.turnId)) return;
        if (msg.type === 'done' || msg.type === 'stopped') { this.clear(true); return; }
        if (msg.type === 'start') this.turnId = msg.turnId;
        if (msg.type !== 'browser_request' && msg.type !== 'browser_cancel') return;
        if (msg.browserShareId !== this.ref.browserShareId) return;
        if (msg.type === 'browser_cancel') {
            if (msg.requestId === this.state.step?.request.requestId) this.expire();
            return;
        }
        this.turnId = msg.turnId;
        if (document.hidden) { this.stop(); return; }
        if (this.state.step) { this.reply(msg, { error: 'Another step is pending.' }); return; }
        try {
            const { action, target } = msg.command;
            const control = target ? this.controls.resolve(target) : undefined;
            if ((action === 'click' || action === 'type' || action === 'point') && !control)
                throw new Error('Observe first and specify a visible target.');
            if ((action === 'click' && control?.disabled) || (action === 'type' && !control?.editable))
                throw new Error('This control does not support that action.');
            if (action === 'observe' && !this.state.paused) {
                this.reply(msg, { result: this.controls.observe() });
                return;
            }
            if (action === 'type') this.initialValue = (control!.element as HTMLInputElement).value;
            const step = { request: msg, target: control, expires: Date.now() + 45_000 };
            this.timer = setTimeout(() => this.expire(), 45_000);
            this.update({ ...this.state, step, notice: undefined });
        } catch (error) {
            this.reply(msg, { error: String(error) });
        }
    }

    pause = () => {
        const { paused, step } = this.state;
        this.update({ ...this.state, paused: !paused });
        if (paused && step?.request.command.action === 'observe') this.complete(step);
    };

    private reply(request: Request, outcome: { result: string } | { error: string }) {
        const { conversationId, browserShareId, turnId, requestId } = request;
        this.send({ type: 'browser_reply', conversationId, browserShareId, turnId, requestId, ...outcome });
    }

    private expire() {
        if (this.state.step) {
            this.finish(this.state.step, { error: 'Step timed out. Ask before trying again.' }, 'Step timed out. No action taken.');
        }
    }

    private finish(step: Step, outcome: { result: string } | { error: string }, notice?: string) {
        if (this.state.step !== step) return;
        clearTimeout(this.timer);
        this.initialValue = undefined;
        this.update({ ...this.state, step: undefined, notice });
        this.reply(step.request, outcome);
    }

    complete(step: Step, byUser = false) {
        if (this.state.step !== step || this.state.paused) return;
        if (Date.now() >= step.expires) { this.expire(); return; }
        if (document.hidden) { this.stop(); return; }
        const { action, target, text } = step.request.command;
        try {
            if (byUser) { this.finish(step, { result: 'User acted on the control. Observe to check the result.' }); return; }
            const control = target ? this.controls.resolve(target) : undefined;
            if (action === 'click') control!.element.click();
            if (action === 'type') {
                if ((control!.element as HTMLInputElement).value !== this.initialValue)
                    throw new Error('The user edited this field. Observe again.');
                replaceText(control!, text!);
            }
            this.finish(step, { result: action === 'observe' ? this.controls.observe() : 'Step completed. Observe to check the result.' });
        } catch (error) {
            this.finish(step, { error: String(error) }, 'The control changed. The agent needs to check it again.');
        }
    }
}
