import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import type { EvidenceDocument } from "./types";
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
  await loadWorkspace();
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


  it("refuses to overwrite a workspace changed by another tab", async () => {
    await saveWorkspace(demoDocuments);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("forensicquery-workspace", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("workspaces", "readwrite");
      transaction.objectStore("workspaces").put(2, "active-revision");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();

    await expect(saveWorkspace(demoDocuments.slice(0, 1))).rejects.toThrow("changed in another tab");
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

  it("rejects sparse document arrays rather than skipping missing entries", async () => {
    const sparse = new Array(1) as EvidenceDocument[];
    await expect(saveWorkspace(sparse)).rejects.toThrow("invalid or exceeds current limits");
  });

  it("rejects malformed data already present in IndexedDB", async () => {
    await saveWorkspace(demoDocuments);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("forensicquery-workspace", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("workspaces", "readwrite");
      transaction.objectStore("workspaces").put([{
        ...demoDocuments[0],
        pageTexts: ["one page for a two-page document"]
      }], "active");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();

    await expect(loadWorkspace()).rejects.toThrow("invalid or exceeds current limits");
  });

  it("rejects sparse page-text arrays", async () => {
    const sparsePages = new Array(2) as string[];
    await expect(saveWorkspace([{
      ...demoDocuments[0],
      pageTexts: sparsePages
    }])).rejects.toThrow("invalid or exceeds current limits");
  });

  it("persists page numbers that have no selectable text", async () => {
    const withPageWarning = [{ ...demoDocuments[0], pagesWithoutText: [2] }];
    await saveWorkspace(withPageWarning);
    await expect(loadWorkspace()).resolves.toEqual(withPageWarning);
  });

  it("persists OCR provenance and per-page confidence", async () => {
    const withOcr = [{
      ...demoDocuments[0],
      ocrPages: [2],
      ocrConfidence: { "2": 87.5 }
    }];
    await saveWorkspace(withOcr);
    await expect(loadWorkspace()).resolves.toEqual(withOcr);
  });


  it("persists valid source-file SHA-256 fingerprints", async () => {
    const fingerprinted = [{ ...demoDocuments[0], contentHash: "a".repeat(64) }];
    await saveWorkspace(fingerprinted);
    await expect(loadWorkspace()).resolves.toEqual(fingerprinted);
  });

  it("rejects malformed source-file fingerprints", async () => {
    await expect(saveWorkspace([{ ...demoDocuments[0], contentHash: "not-a-hash" }]))
      .rejects.toThrow("invalid or exceeds current limits");
  });

  it("rejects invalid OCR page and confidence metadata", async () => {
    await expect(saveWorkspace([{ ...demoDocuments[0], ocrPages: [0] }]))
      .rejects.toThrow("invalid or exceeds current limits");
    await expect(saveWorkspace([{ ...demoDocuments[0], ocrConfidence: { "2": 101 } }]))
      .rejects.toThrow("invalid or exceeds current limits");
    await expect(saveWorkspace([{ ...demoDocuments[0], ocrConfidence: { "1.5": 50 } }]))
      .rejects.toThrow("invalid or exceeds current limits");
  });

  it("rejects invalid page-without-text metadata", async () => {
    await expect(saveWorkspace([{
      ...demoDocuments[0],
      pagesWithoutText: [0, 3]
    }])).rejects.toThrow("invalid or exceeds current limits");

    await expect(saveWorkspace([{
      ...demoDocuments[0],
      pagesWithoutText: [2, 2]
    }])).rejects.toThrow("invalid or exceeds current limits");
  });

  it("does not silently accept malformed page metadata", async () => {
    await expect(saveWorkspace([{
      ...demoDocuments[0],
      pageTexts: ["only one page"]
    }])).rejects.toThrow("invalid or exceeds current limits");
  });
});
