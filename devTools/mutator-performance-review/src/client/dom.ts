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
