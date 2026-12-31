import type { ReviewRecord } from "../shared/types.ts";

export type SaveStatus = "saving" | "saved" | "error";

// Each POST rewrites the same file. Send one at a time, even across mutations.
export function createAutosave(
    persist: (record: ReviewRecord, series?: string) => Promise<void>,
    notify: (message: string, status: SaveStatus) => void,
) {
    let pending: { record: ReviewRecord; series?: string } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writes = Promise.resolve();
    let outstanding = 0;
    const failed = new Set<string>();

    function flush() {
        clearTimeout(timer);
        if (!pending) return;
        const { record, series } = pending;
        const key = series ? `${series}: ${record.mutationId}` : record.mutationId;
        pending = undefined;
        outstanding++;

        writes = writes.then(async () => {
            try {
                await persist(record, series);
                failed.delete(key);
            } catch (error) {
                failed.add(key);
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

    function save(record: ReviewRecord, debounce: boolean, series?: string) {
        // A new edit supersedes only the pending edit for the same mutation.
        if (pending && (pending.record.mutationId !== record.mutationId || pending.series !== series)) flush();
        clearTimeout(timer);
        pending = { record, series };
        notify(record.classification ? "Saving…" : "Removing…", "saving");
        if (debounce) timer = setTimeout(flush, 400);
        else flush();
    }

    return { save, flush, hasUnsavedChanges: () => !!pending || outstanding > 0 || failed.size > 0 };
}
