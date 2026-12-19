import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import { createWorkspaceBackup, parseWorkspaceBackup } from "./workspace-backup";

describe("workspace backup format", () => {
  it("round-trips a validated workspace with page-level evidence", () => {
    const backup = createWorkspaceBackup(demoDocuments);
    const restored = parseWorkspaceBackup(backup);

    expect(restored).toEqual(demoDocuments);
  });

  it("preserves page-level no-selectable-text warnings in backups", () => {
    const documents = [{ ...demoDocuments[0], pagesWithoutText: [2] }];
    expect(parseWorkspaceBackup(createWorkspaceBackup(documents))).toEqual(documents);
  });

  it("preserves OCR provenance and confidence in backups", () => {
    const documents = [{ ...demoDocuments[0], ocrPages: [2], ocrConfidence: { "2": 91 } }];
    expect(parseWorkspaceBackup(createWorkspaceBackup(documents))).toEqual(documents);
  });

  it("rejects malformed JSON with a clear message", () => {
    expect(() => parseWorkspaceBackup("{")).toThrow("not valid workspace backup JSON");
  });

  it("rejects unknown backup formats and versions", () => {
    expect(() => parseWorkspaceBackup(JSON.stringify({
      format: "other-app",
      version: 1,
      documents: demoDocuments
    }))).toThrow("format or version is not supported");

    expect(() => parseWorkspaceBackup(JSON.stringify({
      format: "forensicquery-workspace",
      version: 99,
      documents: demoDocuments
    }))).toThrow("format or version is not supported");
  });

  it("rejects invalid evidence instead of importing partial data", () => {
    expect(() => parseWorkspaceBackup(JSON.stringify({
      format: "forensicquery-workspace",
      version: 1,
      documents: [{ ...demoDocuments[0], id: "" }]
    }))).toThrow("invalid or exceeds current limits");
  });

  it("rejects oversized backup input before parsing", () => {
    expect(() => parseWorkspaceBackup(" ".repeat(12 * 1024 * 1024 + 1)))
      .toThrow("exceeds the 12 MB import limit");
  });
});
