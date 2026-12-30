import { classificationKind } from "../shared/classifications.ts";
import type { IndexedMutation, ReviewRecord } from "../shared/types.ts";

export function selectSidebar(
    mutations: ReadonlyMap<string, IndexedMutation>,
    reviews: ReadonlyMap<string, ReviewRecord>,
    search: string,
    status: string,
) {
    const query = search.trim().toLowerCase();
    const rows = Array.from(mutations, ([id, { meta, observations }]) => {
        const review = reviews.get(id);
        const reviewed = review !== undefined && classificationKind(review.classification) !== null;
        const unstable = new Set(observations.map((observation) => observation.detectionStatus)).size > 1;

        return { id, meta, reviewed, unstable };
    });

    const visible = rows.filter(({ id, meta, reviewed, unstable }) => {
        if (status === "reviewed" && !reviewed) return false;
        if (status === "unreviewed" && reviewed) return false;
        if (status === "unstable" && !unstable) return false;
        if (!query) return true;

        return [meta.mutatorName, meta.source?.file, id].join(" ").toLowerCase().includes(query);
    });

    return { visible, reviewedCount: rows.filter((row) => row.reviewed).length };
}
