import type { EvidenceDocument } from "./types";
import { validateWorkspaceDocuments } from "./workspace-storage";

const BACKUP_FORMAT = "forensicquery-workspace";
const BACKUP_VERSION = 1;
const MAX_BACKUP_CHARS = 12 * 1024 * 1024;

export function createWorkspaceBackup(documents: EvidenceDocument[]): string {
  const safeDocuments = validateWorkspaceDocuments(documents);
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    documents: safeDocuments
  }, null, 2);
}

export function parseWorkspaceBackup(contents: string): EvidenceDocument[] {
  if (contents.length > MAX_BACKUP_CHARS) {
    throw new Error("The backup file exceeds the 12 MB import limit.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw new Error("The selected file is not valid workspace backup JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The selected file is not a ForensicQuery workspace backup.");
  }

  const backup = parsed as Record<string, unknown>;
  if (backup.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION) {
    throw new Error("This workspace backup format or version is not supported.");
  }

  return validateWorkspaceDocuments(backup.documents);
}
