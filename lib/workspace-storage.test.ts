import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import { loadWorkspace, saveWorkspace } from "./workspace-storage";

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase("forensicquery-workspace");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Database deletion was blocked."));
  });
}

afterEach(async () => {
  await deleteDatabase();
});

describe("local workspace storage", () => {
  it("returns null when no workspace has been saved", async () => {
    await expect(loadWorkspace()).resolves.toBeNull();
  });

  it("round-trips evidence and page-level text through IndexedDB", async () => {
    await saveWorkspace(demoDocuments);
    const restored = await loadWorkspace();

    expect(restored).toEqual(demoDocuments);
    expect(restored?.[0].pageTexts).toEqual(demoDocuments[0].pageTexts);
  });

  it("replaces the active workspace atomically", async () => {
    await saveWorkspace(demoDocuments);
    const nextWorkspace = demoDocuments.slice(0, 2);

    await saveWorkspace(nextWorkspace);

    expect(await loadWorkspace()).toEqual(nextWorkspace);
  });

  it("rejects duplicate source IDs before saving", async () => {
    const duplicate = [demoDocuments[0], { ...demoDocuments[1], id: demoDocuments[0].id }];

    await expect(saveWorkspace(duplicate)).rejects.toThrow("duplicate source IDs");
    await expect(loadWorkspace()).resolves.toBeNull();
  });

  it("rejects workspaces that exceed document or text limits", async () => {
    await expect(saveWorkspace(Array.from({ length: 61 }, (_, index) => ({
      ...demoDocuments[0],
      id: `DOC-${index}`
    })))).rejects.toThrow("invalid or exceeds current limits");

    await expect(saveWorkspace([{
      ...demoDocuments[0],
      text: "x".repeat(500_001),
      pageTexts: undefined
    }])).rejects.toThrow("invalid or exceeds current limits");
  });

  it("does not silently accept malformed page metadata", async () => {
    await expect(saveWorkspace([{
      ...demoDocuments[0],
      pageTexts: ["only one page"]
    }])).rejects.toThrow("invalid or exceeds current limits");
  });
});
