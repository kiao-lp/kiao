import type { FlowNode, Workflow } from './boardContent';
import { equalGroupValues } from './groupValues';

interface BoardItem { id: string; revision?: number }

interface Write<T> {
    local: T;
    saved?: T;
}

/** A watch snapshot and the PATCH that produced it can arrive in either order. */
export class PendingFields<T extends BoardItem> {
    private readonly items = new Map<string, Map<keyof T, Write<T>>>();

    begin(local: T, fields: readonly (keyof T)[]) {
        const edits = this.items.get(local.id) ?? new Map<keyof T, Write<T>>();
        this.items.set(local.id, edits);
        const write: Write<T> = { local };
        for (const field of fields) edits.set(field, write);

        return (saved: T | null) => {
            write.saved = saved ?? undefined;
            if (saved?.revision !== undefined) return;
            for (const field of fields) {
                if (edits.get(field) === write) edits.delete(field);
            }
            if (!edits.size && this.items.get(local.id) === edits) this.items.delete(local.id);
        };
    }

    reconcile(merged: T, ours: T, server: T): T {
        const edits = this.items.get(ours.id);
        if (!edits) return merged;
        let result = merged;
        for (const [field, { local, saved }] of edits) {
            // Another local operation, such as dragging a resized card, can also change a field.
            if (!equalGroupValues(ours[field], local[field])) {
                edits.delete(field);
                continue;
            }
            let value = ours[field];
            if (saved?.revision !== undefined && server.revision !== undefined && server.revision >= saved.revision) {
                // Keep editable spelling such as a blank criterion while the service echoes its normalized form.
                if (!equalGroupValues(server[field], saved[field]) || equalGroupValues(value, server[field])) {
                    value = server[field];
                    edits.delete(field);
                }
            }
            if (value !== merged[field]) {
                if (result === merged) result = { ...merged };
                result[field] = value;
            }
        }
        if (!edits.size) this.items.delete(ours.id);
        return result;
    }

    forget(id: string) { this.items.delete(id); }
}

export class PendingBoardEdits {
    readonly flowNodes = new PendingFields<FlowNode>();
    readonly workflows = new PendingFields<Workflow>();
}
