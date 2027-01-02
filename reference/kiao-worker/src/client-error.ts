export class WorkerError extends Error {
    response: { status: number; statusText: string };

    constructor(message: string, status: number, statusText: string, readonly requestId?: string) {
        super(message);
        this.response = { status, statusText };
    }
}

/**
 * The service's own words for a refusal, when it has any. Every 4xx here is written as user-facing
 * copy — "ffmpeg is not installed", "this component is not installed by this service" — and showing
 * the status line instead would throw away the only sentence that says what to do about it.
 */
export const errorText = async (response: Response, fallback: string): Promise<string> => {
    try {
        const body = (await response.text()).trim();
        if (body) return body;
    } catch {
        // A body that cannot be read is not worth a second failure.
    }
    return `${fallback}: ${response.statusText}`;
};
