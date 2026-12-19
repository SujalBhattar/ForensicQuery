import type { EvidenceDocument } from "./types";

const DATABASE_NAME = "forensicquery-workspace";
const DATABASE_VERSION = 1;
const STORE_NAME = "workspaces";
const ACTIVE_WORKSPACE_KEY = "active";
const ACTIVE_REVISION_KEY = "active-revision";
let lastSeenRevision = 0;
const MAX_DOCUMENTS = 60;
const MAX_DOCUMENT_CHARS = 500_000;
const MAX_TOTAL_CHARS = 1_500_000;
const MAX_PAGES = 250;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Local browser storage is unavailable."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local workspace storage."));
    request.onblocked = () => reject(new Error("Local workspace storage is blocked by another browser tab."));
  });
}

function isEvidenceDocument(value: unknown): value is EvidenceDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const document = value as Record<string, unknown>;
  if (
    typeof document.id !== "string" || !document.id.trim() || document.id.length > 120 ||
    typeof document.title !== "string" || !document.title.trim() || document.title.length > 240 ||
    typeof document.kind !== "string" || document.kind.length > 100 ||
    typeof document.date !== "string" || document.date.length > 80 ||
    !Number.isInteger(document.pages) || (document.pages as number) < 1 || (document.pages as number) > MAX_PAGES ||
    typeof document.text !== "string" || document.text.length > MAX_DOCUMENT_CHARS ||
    (document.source !== "demo" && document.source !== "upload")
  ) return false;

  if (document.pagesWithoutText !== undefined) {
    if (
      !Array.isArray(document.pagesWithoutText) ||
      document.pagesWithoutText.length > MAX_PAGES ||
      !document.pagesWithoutText.every((page): page is number =>
        Number.isInteger(page) && page >= 1 && page <= (document.pages as number)
      ) ||
      new Set(document.pagesWithoutText).size !== document.pagesWithoutText.length
    ) return false;
  }


  if (document.ocrPages !== undefined) {
    if (
      !Array.isArray(document.ocrPages) ||
      document.ocrPages.length > MAX_PAGES ||
      !document.ocrPages.every((page): page is number =>
        Number.isInteger(page) && page >= 1 && page <= (document.pages as number)
      ) ||
      new Set(document.ocrPages).size !== document.ocrPages.length
    ) return false;
  }

  if (document.contentHash !== undefined && (typeof document.contentHash !== "string" || !/^[a-f0-9]{64}$/i.test(document.contentHash))) return false;

  if (document.ocrConfidence !== undefined) {
    if (!document.ocrConfidence || typeof document.ocrConfidence !== "object" || Array.isArray(document.ocrConfidence)) return false;
    const confidenceEntries = Object.entries(document.ocrConfidence as Record<string, unknown>);
    if (confidenceEntries.length > MAX_PAGES || !confidenceEntries.every(([page, score]) =>
      /^\d+$/.test(page) && Number.isInteger(Number(page)) && Number(page) >= 1 &&
      Number(page) <= (document.pages as number) && typeof score === "number" &&
      Number.isFinite(score) && score >= 0 && score <= 100
    )) return false;
  }

  if (document.pageTexts !== undefined) {
    if (!Array.isArray(document.pageTexts) || document.pageTexts.length !== document.pages) return false;
    const pages: unknown[] = Array.from(document.pageTexts);
    if (!pages.every((page): page is string => typeof page === "string" && page.length <= MAX_DOCUMENT_CHARS)) {
      return false;
    }
    return pages.reduce((sum, page) => sum + page.length, 0) <= MAX_DOCUMENT_CHARS;
  }

  return document.text.length <= MAX_DOCUMENT_CHARS;
}

export function validateWorkspaceDocuments(value: unknown): EvidenceDocument[] {
  if (!Array.isArray(value) || value.length > MAX_DOCUMENTS) {
    throw new Error("The saved workspace is invalid or exceeds current limits. The saved data was left untouched.");
  }

  const candidates: unknown[] = Array.from(value);
  if (!candidates.every(isEvidenceDocument)) {
    throw new Error("The saved workspace is invalid or exceeds current limits. The saved data was left untouched.");
  }

  const documents = candidates as EvidenceDocument[];
  const ids = new Set<string>();
  let totalChars = 0;
  for (const document of documents) {
    if (ids.has(document.id)) {
      throw new Error("The saved workspace contains duplicate source IDs. The saved data was left untouched.");
    }
    ids.add(document.id);
    totalChars += document.pageTexts?.length
      ? document.pageTexts.reduce((sum, page) => sum + page.length, 0)
      : document.text.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      throw new Error("The saved workspace exceeds current text limits. The saved data was left untouched.");
    }
  }

  return documents;
}

export async function loadWorkspace(): Promise<EvidenceDocument[] | null> {
  const database = await openDatabase();
  try {
    const stored = await new Promise<{ value: unknown; revision: number }>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const store = transaction.objectStore(STORE_NAME);
      const workspaceRequest = store.get(ACTIVE_WORKSPACE_KEY);
      const revisionRequest = store.get(ACTIVE_REVISION_KEY);
      let value: unknown;
      let revision = 0;
      let workspaceReady = false;
      let revisionReady = false;
      const finish = () => {
        if (workspaceReady && revisionReady) resolve({ value, revision });
      };
      workspaceRequest.onsuccess = () => { value = workspaceRequest.result; workspaceReady = true; finish(); };
      revisionRequest.onsuccess = () => { revision = Number(revisionRequest.result ?? 0); revisionReady = true; finish(); };
      workspaceRequest.onerror = () => reject(workspaceRequest.error ?? new Error("Could not read the local workspace."));
      revisionRequest.onerror = () => reject(revisionRequest.error ?? new Error("Could not read workspace revision."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local workspace read was aborted."));
    });
    lastSeenRevision = Number.isSafeInteger(stored.revision) && stored.revision >= 0 ? stored.revision : 0;
    return stored.value === undefined ? null : validateWorkspaceDocuments(stored.value);
  } finally {
    database.close();
  }
}

export async function saveWorkspace(documents: EvidenceDocument[]): Promise<void> {
  const safeDocuments = validateWorkspaceDocuments(documents);
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const revisionRequest = store.get(ACTIVE_REVISION_KEY);
      let nextRevision = lastSeenRevision + 1;
      revisionRequest.onsuccess = () => {
        const currentRevision = Number(revisionRequest.result ?? 0);
        if (currentRevision !== lastSeenRevision) {
          transaction.abort();
          reject(new Error("This workspace was changed in another tab. Reload the page before saving to avoid overwriting newer evidence."));
          return;
        }
        nextRevision = currentRevision + 1;
        store.put(safeDocuments, ACTIVE_WORKSPACE_KEY);
        store.put(nextRevision, ACTIVE_REVISION_KEY);
      };
      revisionRequest.onerror = () => reject(revisionRequest.error ?? new Error("Could not verify workspace revision."));
      transaction.oncomplete = () => { lastSeenRevision = nextRevision; resolve(); };
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the local workspace."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Local workspace save was aborted."));
    });
  } finally {
    database.close();
  }
}

export async function clearWorkspace(): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(ACTIVE_WORKSPACE_KEY);
      transaction.objectStore(STORE_NAME).delete(ACTIVE_REVISION_KEY);
      transaction.oncomplete = () => { lastSeenRevision = 0; resolve(); };
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not discard the saved workspace."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Workspace discard was aborted."));
    });
  } finally {
    database.close();
  }
}
