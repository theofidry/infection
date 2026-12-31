import { classificationFor, hasDispute } from "../shared/metrics.ts";
import { classificationKind, IGNORED_CLASSIFICATION } from "../shared/classifications.ts";
import type { IndexedMutation, ReviewRecord } from "../shared/types.ts";

export function selectSidebar(
    mutations: ReadonlyMap<string, IndexedMutation>,
    reviews: ReadonlyMap<string, ReviewRecord>,
    search: string,
    status: string,
    classificationFilter = "all",
) {
    const query = search.trim().toLowerCase();
    const rows = Array.from(mutations, ([id, mutation]) => {
        const review = reviews.get(id);
        const { meta, observations } = mutation;
        const classification = classificationFor(mutation, review);
        const kind = classificationKind(classification);
        const reviewed = kind !== null;
        const ignored = classification === IGNORED_CLASSIFICATION;
        const disputed = ignored && hasDispute(review);
        const unstable = new Set(observations.map((observation) => observation.detectionStatus)).size > 1;

        return { id, meta, classification, kind, reviewed, unstable, ignored, disputed };
    });

    const visible = rows.filter(({ id, meta, classification, kind, reviewed, unstable, ignored, disputed }) => {
        if (
            classificationFilter !== "all" &&
            (!reviewed || (classificationFilter !== kind && classificationFilter !== classification))
        )
            return false;
        if (status === "reviewed" && !reviewed) return false;
        if (status === "unreviewed" && reviewed) return false;
        if (status === "unstable" && !unstable) return false;
        if (status === "ignored" && !ignored) return false;
        if (status === "disputed" && !disputed) return false;
        if (!query) return true;

        return [meta.mutatorName, meta.source?.file, id].join(" ").toLowerCase().includes(query);
    });

    return { visible, reviewedCount: rows.filter((row) => row.reviewed).length };
}
