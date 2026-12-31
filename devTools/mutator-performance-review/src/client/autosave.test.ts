import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAutosave } from "./autosave.ts";

const review = {
    mutationId: "first",
    classification: "actionable — tests",
    reviewer: null,
    rationale: "Missing assertion",
    proposedImprovement: null,
    uncertainty: null,
};

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

test("clearing a classification cancels the pending text edit", async () => {
    const persist = vi.fn(async () => {});
    const autosave = createAutosave(persist, vi.fn());
    const removal = { ...review, classification: "" };

    autosave.save(review, true);
    autosave.save(removal, false);
    await vi.runAllTimersAsync();

    expect(persist.mock.calls).toEqual([[removal, undefined]]);
    expect(autosave.hasUnsavedChanges()).toBe(false);
});

test("typing coalesces edits without losing the previous mutation's draft", async () => {
    const persist = vi.fn(async () => {});
    const autosave = createAutosave(persist, vi.fn());
    const next = { ...review, mutationId: "second" };

    autosave.save({ ...review, rationale: "Mis" }, true);
    autosave.save(review, true);
    await vi.advanceTimersByTimeAsync(399);

    expect(persist).not.toHaveBeenCalled();

    autosave.save(next, true);
    await vi.advanceTimersByTimeAsync(400);

    expect(persist.mock.calls).toEqual([
        [review, undefined],
        [next, undefined],
    ]);
});

test("waits for the first write before sending another and reporting success", async () => {
    const first = Promise.withResolvers<void>();
    const persist = vi.fn(async () => {}).mockReturnValueOnce(first.promise);
    const notify = vi.fn();
    const autosave = createAutosave(persist, notify);

    autosave.save(review, false);
    autosave.save({ ...review, classification: "" }, false);
    await vi.runAllTimersAsync();

    expect(persist).toHaveBeenCalledTimes(1);
    expect(autosave.hasUnsavedChanges()).toBe(true);

    first.resolve();
    await vi.runAllTimersAsync();

    expect(persist).toHaveBeenCalledTimes(2);
    expect(notify).not.toHaveBeenCalledWith("Saved", "saved");
    expect(notify).toHaveBeenLastCalledWith("Removed", "saved");
});

test("a successful write for another mutation cannot hide a failed save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const persist = vi.fn(async () => {}).mockRejectedValueOnce(new Error("offline"));
    const notify = vi.fn();
    const autosave = createAutosave(persist, notify);

    autosave.save(review, false);
    autosave.save({ ...review, mutationId: "second" }, false);
    await vi.runAllTimersAsync();

    expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("first"), "error");
    expect(autosave.hasUnsavedChanges()).toBe(true);

    autosave.save(review, true);
    autosave.flush();
    await vi.runAllTimersAsync();

    expect(autosave.hasUnsavedChanges()).toBe(false);
});
