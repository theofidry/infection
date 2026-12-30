import { CLASSIFICATIONS } from "../shared/classifications.ts";
import type { ReviewRecord } from "../shared/types.ts";

interface ReviewDraft {
    reviewer: string;
    classification: string;
    rationale: string;
    proposedImprovement: string;
    uncertainty: string;
}

export function renderReviewForm(
    mutationId: string,
    existing: ReviewRecord | undefined,
    save: (record: ReviewRecord, debounce: boolean) => void,
): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = "<h2>Review</h2>";

    const draft: ReviewDraft = {
        reviewer: existing?.reviewer ?? "",
        classification: existing?.classification ?? "",
        rationale: existing?.rationale ?? "",
        proposedImprovement: existing?.proposedImprovement ?? "",
        uncertainty: existing?.uncertainty ?? "",
    };

    function saveDraft(debounce: boolean) {
        save(
            {
                mutationId,
                reviewer: draft.reviewer || null,
                classification: draft.classification,
                rationale: draft.rationale || null,
                proposedImprovement: draft.proposedImprovement || null,
                uncertainty: draft.uncertainty || null,
            },
            debounce,
        );
    }

    const group = document.createElement("fieldset");
    const classificationLabel = document.createElement("legend");
    classificationLabel.className = "field-label";
    classificationLabel.innerHTML = 'Classification <span class="required-mark">(required to save)</span>';
    group.appendChild(classificationLabel);

    const classificationList = document.createElement("div");
    classificationList.className = "classification-list";
    for (const c of CLASSIFICATIONS) {
        const option = document.createElement("label");
        option.className = "classification-option";

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "classification";
        radio.value = c.value;
        radio.checked = draft.classification === c.value;
        radio.onclick = () => {
            // A radio can't natively be unchecked by clicking it again, but that's how we support
            // un-reviewing (clearing the mandatory classification) — so intercept a click on the
            // already-selected option and force it back off instead of leaving it checked.
            const wasSelected = draft.classification === c.value;
            draft.classification = wasSelected ? "" : c.value;
            radio.checked = !wasSelected;
            saveDraft(false);
        };

        const text = document.createElement("span");
        text.className = "option-text";
        const term = document.createElement("span");
        term.className = "term";
        term.textContent = c.value;
        const legend = document.createElement("span");
        legend.className = "legend-text";
        legend.textContent = c.description;
        text.append(term, legend);

        option.append(radio, text);
        classificationList.appendChild(option);
    }
    group.appendChild(classificationList);
    card.append(group);

    const fields: Array<[keyof ReviewDraft, string, "input" | "textarea"]> = [
        ["reviewer", "Reviewer", "input"],
        ["rationale", "Rationale", "textarea"],
        ["proposedImprovement", "Proposed improvement", "textarea"],
        ["uncertainty", "Uncertainty", "input"],
    ];

    for (const [key, label, tag] of fields) {
        const field = document.createElement("div");
        field.className = "field";
        const labelEl = document.createElement("label");
        labelEl.textContent = label;
        const input = document.createElement(tag) as HTMLInputElement | HTMLTextAreaElement;
        if (tag === "input") (input as HTMLInputElement).type = "text";
        input.id = `review-${key}`;
        labelEl.htmlFor = input.id;
        input.value = draft[key];
        input.oninput = () => {
            draft[key] = input.value;
            saveDraft(true);
        };
        field.append(labelEl, input);
        card.appendChild(field);
    }

    return card;
}
