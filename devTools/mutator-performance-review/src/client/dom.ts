export function el<T extends HTMLElement = HTMLElement>(id: string): T {
    const found = document.getElementById(id);
    if (found === null) throw new Error(`Missing #${id}`);
    return found as T;
}

export function renderReviewProgress(prefix: string, reviewed: number, total: number): void {
    const label = el(`${prefix}-label`);
    const count = document.createElement("b");
    count.textContent = `${reviewed} / ${total}`;
    label.replaceChildren(count, " reviewed");

    const percent = total ? (reviewed / total) * 100 : 0;
    const bar = el(`${prefix}-bar`);
    bar.title = `${reviewed} of ${total} mutations reviewed (${percent.toFixed(0)}%)`;
    bar.setAttribute("aria-valuenow", String(percent));
    bar.setAttribute("aria-valuetext", bar.title);
    el(`${prefix}-fill`).style.width = `${percent}%`;
}

export function copyable(label: string, value: string, caption = label): HTMLDivElement {
    const field = document.createElement("div");
    field.className = "copy-field";
    const text = document.createElement("code");
    text.textContent = value;
    const button = document.createElement("button");
    button.type = "button";
    button.title = `Copy ${label}`;
    button.setAttribute("aria-label", button.title);
    button.innerHTML = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
        <rect x="7" y="7" width="11" height="11" rx="2"/>
        <path d="M13 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1"/>
    </svg>`;
    const feedback = document.createElement("span");
    feedback.setAttribute("role", "status");
    button.onclick = async () => {
        try {
            await navigator.clipboard.writeText(value);
            feedback.textContent = "Copied";
        } catch {
            feedback.textContent = "Copy failed. Select the text to copy it manually.";
        }
    };
    button.onblur = () => {
        feedback.textContent = "";
    };
    field.append(caption, text, button, feedback);
    return field;
}
