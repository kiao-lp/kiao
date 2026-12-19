/** Starts the first write immediately, including when flushing on unload. */
export class FileWriteQueue {
    private last: Promise<void> | null = null;

    get pending() { return this.last; }

    enqueue(write: () => Promise<void>) {
        const next = this.last ? this.last.then(write, write) : write();
        this.last = next;
        const release = () => { if (this.last === next) this.last = null; };
        void next.then(release, release);
        return next;
    }
}
