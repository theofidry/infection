import type { ReviewRecord } from "../shared/types.ts";

export type SaveStatus = "saving" | "saved" | "error";

// Each POST rewrites the same file. Send one at a time, even across mutations.
export function createAutosave(
    persist: (record: ReviewRecord) => Promise<void>,
    notify: (message: string, status: SaveStatus) => void,
) {
    let pending: ReviewRecord | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writes = Promise.resolve();
    let outstanding = 0;
    const failed = new Set<string>();

    function flush() {
        clearTimeout(timer);
        const record = pending;
        if (!record) return;
        pending = undefined;
        outstanding++;

        writes = writes.then(async () => {
            try {
                await persist(record);
                failed.delete(record.mutationId);
            } catch (error) {
                failed.add(record.mutationId);
                console.error(error);
            }
            outstanding--;
            if (outstanding || pending) return;

            if (failed.size) {
                notify(`Failed to save reviews for ${[...failed].join(", ")}. Check the server and retry.`, "error");
            } else {
                notify(record.classification ? "Saved" : "Removed", "saved");
            }
        });
    }

    function save(record: ReviewRecord, debounce: boolean) {
        // A new edit supersedes only the pending edit for the same mutation.
        if (pending && pending.mutationId !== record.mutationId) flush();
        clearTimeout(timer);
        pending = record;
        notify(record.classification ? "Saving…" : "Removing…", "saving");
        if (debounce) timer = setTimeout(flush, 400);
        else flush();
    }

    return { save, flush, hasUnsavedChanges: () => !!pending || outstanding > 0 || failed.size > 0 };
}

export async function persistReview(record: ReviewRecord): Promise<void> {
    const response = await fetch("/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(record),
        keepalive: document.hidden,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
}
