"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronDown, CircleHelp, Clock3, Download, FilePlus2, FileText, FileUp, Fingerprint, FolderOpen, Search, ShieldCheck, Sparkles, UploadCloud, AlertTriangle, X } from "lucide-react";
import { demoDocuments } from "@/lib/demo-data";
import { getEvidenceSearchTerms, searchEvidence } from "@/lib/retrieval";
import { detectEvidenceReviewSignals } from "@/lib/evidence-review";
import { buildCaseChronology } from "@/lib/chronology";
import type { EvidenceDocument, QueryResult } from "@/lib/types";
import { clearWorkspace, loadWorkspace, saveWorkspace } from "@/lib/workspace-storage";
import { createWorkspaceBackup, parseWorkspaceBackup } from "@/lib/workspace-backup";
import { recognizeScannedPdfPages } from "@/lib/browser-ocr";
import { mergeOcrPageResults } from "@/lib/ocr-results";

const suggested = [
  "What is documented about the east service entrance alert?",
  "Was the sensor inspection completed on 14 October?",
  "Do the records identify who was associated with the alert?"
];

function createEvidenceId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function sha256File(file: File): Promise<string | undefined> {
  if (typeof crypto === "undefined" || !crypto.subtle?.digest) return undefined;
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

export default function Home() {
  const [documents, setDocuments] = useState<EvidenceDocument[]>(demoDocuments);
  const [storageReady, setStorageReady] = useState(false);
  const [storageStatus, setStorageStatus] = useState<"loading" | "saving" | "saved" | "error">("loading");
  const [storageMessage, setStorageMessage] = useState("");
  const [question, setQuestion] = useState(suggested[0]);
  const [activeHit, setActiveHit] = useState(0);
  const [compareLeft, setCompareLeft] = useState(0);
  const [compareRight, setCompareRight] = useState(1);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState("");
  const [uploadMessage, setUploadMessage] = useState("");
  const [allowExternalSynthesis, setAllowExternalSynthesis] = useState(false);
  const [answer, setAnswer] = useState("");
  const [claims, setClaims] = useState<Array<{ text: string; sourceIds: string[]; evidence: Array<{ sourceId: string; location: string; excerpt: string }> }>>([]);
  const [provider, setProvider] = useState("extractive");
  const [result, setResult] = useState<QueryResult>(() => searchEvidence(suggested[0], demoDocuments));
  const [showAll, setShowAll] = useState(false);
  const [showAllTimeline, setShowAllTimeline] = useState(false);
  const [activeSection, setActiveSection] = useState<"overview" | "evidence" | "analysis" | "timeline" | "review">("overview");
  const [selectedGraphDoc, setSelectedGraphDoc] = useState<string>("EV-001");
  const [selectedChronologyEvent, setSelectedChronologyEvent] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const sourceContextRef = useRef<HTMLDivElement>(null);
  const answerAbortRef = useRef<AbortController | null>(null);
  const answerRequestIdRef = useRef(0);
  const uploadCount = documents.filter((doc) => doc.source === "upload").length;
  const evidenceReview = useMemo(() => detectEvidenceReviewSignals(documents), [documents]);
  const reviewSignals = evidenceReview.signals;
  const chronology = useMemo(() => buildCaseChronology(documents), [documents]);
  const selectedTimelineEvent = chronology.events.find((event) => event.id === selectedChronologyEvent);
  const isDemoWorkspace = documents.length > 0 && documents.every((doc) => doc.source === "demo" && demoDocuments.some((demo) => demo.id === doc.id));
  const workspaceName = isDemoWorkspace ? "Northbridge Inquiry" : "Evidence workspace";
  const workspaceReference = isDemoWorkspace ? "Case FQ-001 · Demonstration" : `Local workspace · ${documents.length} sources`;
  const workspaceReady = storageReady || storageStatus === "error";

  useEffect(() => {
    let active = true;
    loadWorkspace()
      .then((savedWorkspace) => {
        if (!active) return;
        if (savedWorkspace) {
          setDocuments(savedWorkspace);
          setResult(searchEvidence(suggested[0], savedWorkspace));
          setSelectedGraphDoc(savedWorkspace[0]?.id ?? "");
          setSelectedChronologyEvent(null);
        }
        setStorageReady(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStorageStatus("error");
        setStorageMessage(error instanceof Error ? error.message : "Local workspace storage is unavailable.");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    let active = true;
    setStorageStatus("saving");
    saveWorkspace(documents)
      .then(() => {
        if (active) {
          setStorageStatus("saved");
          setStorageMessage("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setStorageStatus("error");
          setStorageMessage(error instanceof Error ? error.message : "The workspace could not be saved locally.");
        }
      });
    return () => { active = false; };
  }, [documents, storageReady]);

  async function handleFiles(files: FileList | null) {
    if (!files || uploading || !workspaceReady) return;
    const selectedFiles = Array.from(files);
    const additions: EvidenceDocument[] = [];
    const errors: string[] = [];
    let acceptedChars = documents.reduce(
      (sum, doc) => sum + (doc.pageTexts?.length ? doc.pageTexts.reduce((pageSum, page) => pageSum + page.length, 0) : doc.text.length),
      0
    );

    if (documents.length + selectedFiles.length > 60) {
      setUploadMessage("A workspace can contain at most 60 evidence files. Remove files or select fewer.");
      return;
    }

    setUploading(true);
    setUploadMessage("Preparing evidence files…");
    try {
      for (const file of selectedFiles) {
        try {
          let text = "";
          let pageTexts: string[] | undefined;
          let pagesWithoutText: number[] | undefined;
          let ocrPages: number[] | undefined;
          let ocrConfidence: Record<string, number> | undefined;
          if (/\.pdf$/i.test(file.name)) {
            if (file.size > 12 * 1024 * 1024) {
              errors.push(`${file.name}: PDF exceeds the 12 MB limit.`);
              continue;
            }
            const body = new FormData();
            body.append("file", file);
            const response = await fetch("/api/extract", { method: "POST", body });
            const extracted = await response.json().catch(() => ({})) as { text?: string; pages?: string[]; pagesWithoutText?: number[]; error?: string };
            const scannedOnlyResponse = response.status === 422 && Boolean(extracted.pagesWithoutText?.length) && Array.isArray(extracted.pages);
            if (!response.ok && !scannedOnlyResponse) {
              errors.push(`${file.name}: ${extracted.error || "PDF extraction failed."}${extracted.pagesWithoutText?.length ? ` No selectable text on page(s) ${extracted.pagesWithoutText.join(", ")}.` : ""}`);
              continue;
            }
            text = extracted.text ?? "";
            pageTexts = extracted.pages;
            pagesWithoutText = extracted.pagesWithoutText?.length ? extracted.pagesWithoutText : undefined;

            if (pagesWithoutText?.length && pageTexts) {
              try {
                setOcrStatus(`Running private, in-browser OCR for ${file.name}…`);
                const recognizedPages = await recognizeScannedPdfPages(file, pagesWithoutText, (progress) => {
                  setOcrStatus(`OCR ${file.name}: page ${progress.page} · ${progress.completed}/${progress.total} complete`);
                });
                const mergedOcr = mergeOcrPageResults(pageTexts, recognizedPages);
                pageTexts = mergedOcr.pageTexts;
                ocrPages = mergedOcr.ocrPages;
                ocrConfidence = mergedOcr.ocrConfidence;
                pagesWithoutText = mergedOcr.pagesWithoutText;
                text = mergedOcr.text;
              } catch (ocrError) {
                errors.push(`${file.name}: local OCR could not process scanned pages. ${ocrError instanceof Error ? ocrError.message : "Try a smaller or clearer PDF."}`);
              } finally {
                setOcrStatus("");
              }
            }
          } else if (/\.(txt|md|csv)$/i.test(file.name)) {
            if (file.size > 2 * 1024 * 1024) {
              errors.push(`${file.name}: text files must be 2 MB or smaller.`);
              continue;
            }
            text = await file.text();
          } else {
            errors.push(`${file.name}: unsupported file type.`);
            continue;
          }

          const effectiveChars = pageTexts?.length
            ? pageTexts.reduce((sum, page) => sum + page.length, 0)
            : text.length;
          const candidateText = pageTexts?.length ? pageTexts.join("\n\n") : text;
          const duplicate = [...documents, ...additions].some((existing) =>
            existing.title === file.name &&
            (existing.pageTexts?.length ? existing.pageTexts.join("\n\n") : existing.text) === candidateText
          );
          if (duplicate) {
            errors.push(`${file.name}: this file is already in the workspace.`);
            continue;
          }
          if (!text.trim()) {
            errors.push(`${file.name}: no readable text was found.`);
            continue;
          }
          if (effectiveChars > 500_000) {
            errors.push(`${file.name}: extracted text exceeds the 500,000-character per-file limit.`);
            continue;
          }
          if (acceptedChars + effectiveChars > 1_500_000) {
            errors.push(`${file.name}: adding this file would exceed the workspace text limit.`);
            continue;
          }

          const contentHash = await sha256File(file);
          acceptedChars += effectiveChars;
          additions.push({
            id: `UP-${createEvidenceId()}`,
            title: file.name,
            kind: file.name.split(".").pop()?.toUpperCase() ?? "Document",
            date: "Date unavailable",
            pages: pageTexts?.length ?? 1,
            text,
            pageTexts,
            pagesWithoutText,
            ocrPages,
            ocrConfidence,
            contentHash,
            source: "upload"
          });
        } catch {
          errors.push(`${file.name}: the file could not be read. Try exporting it again.`);
        }
      }

      if (additions.length) {
        answerRequestIdRef.current += 1;
        answerAbortRef.current?.abort();
        answerAbortRef.current = null;
        setLoading(false);
        const nextDocuments = [...documents, ...additions];
        setDocuments(nextDocuments);
        const partialTextDocs = additions.filter((document) => document.pagesWithoutText?.length);
        const ocrDocs = additions.filter((document) => document.ocrPages?.length);
        const lowConfidenceDocs = additions.filter((document) => document.ocrConfidence && Object.values(document.ocrConfidence).some((confidence) => confidence < 55));
        const ocrNote = [
          ocrDocs.length ? ` OCR completed locally for ${ocrDocs.map((document) => `${document.title}: page(s) ${document.ocrPages?.join(", ")}`).join("; ")}.` : "",
          partialTextDocs.length ? ` No readable text remains on ${partialTextDocs.map((document) => `${document.title}: page(s) ${document.pagesWithoutText?.join(", ")}`).join("; ")}.` : "",
          lowConfidenceDocs.length ? " Some OCR pages have low recognition confidence; verify their text against the original PDF." : ""
        ].join("");
        setUploadMessage(errors.length
          ? `Added ${additions.length} file(s). ${errors.length} file(s) could not be added: ${errors.join(" ")}${ocrNote}`
          : `Added ${additions.length} file(s) successfully.${ocrNote}`);
      } else {
        setUploadMessage(errors.length ? errors.join(" ") : "No supported files were selected.");
      }
    } finally {
      setOcrStatus("");
      setUploading(false);
    }
  }

  function removeEvidenceDocument(documentId: string) {
    const documentToRemove = documents.find((document) => document.id === documentId);
    if (!documentToRemove) return;
    if (!window.confirm(`Remove "${documentToRemove.title}" from the active workspace? This does not remove exported backup files.`)) return;

    answerRequestIdRef.current += 1;
    answerAbortRef.current?.abort();
    answerAbortRef.current = null;
    setLoading(false);
    const nextDocuments = documents.filter((document) => document.id !== documentId);
    setDocuments(nextDocuments);
    setResult(searchEvidence(question, nextDocuments));
    setAnswer("");
    setClaims([]);
    setProvider("extractive");
    setActiveHit(0);
    setSelectedGraphDoc(nextDocuments[0]?.id ?? "");
    setSelectedChronologyEvent(null);
    setUploadMessage(`Removed "${documentToRemove.title}" from the workspace. Saving locally…`);
  }

  async function discardSavedWorkspace() {
    if (!window.confirm("Discard the saved local workspace and start with the fictional demo? Export a backup first if you need to preserve it.")) return;
    answerRequestIdRef.current += 1;
    answerAbortRef.current?.abort();
    answerAbortRef.current = null;
    setLoading(false);
    try {
      await clearWorkspace();
      setDocuments(demoDocuments);
      setQuestion(suggested[0]);
      setResult(searchEvidence(suggested[0], demoDocuments));
      setAnswer("");
      setClaims([]);
      setProvider("extractive");
      setActiveHit(0);
      setSelectedGraphDoc("EV-001");
      setSelectedChronologyEvent(null);
      setStorageReady(true);
      setStorageStatus("saved");
      setStorageMessage("The saved workspace was discarded. The fictional demo is ready to save.");
    } catch (error) {
      setStorageMessage(error instanceof Error ? error.message : "The saved workspace could not be discarded.");
    }
  }

  function resetToDemoWorkspace() {
    if (!window.confirm("This replaces the current local workspace with the fictional Northbridge demo. Export a backup first if you want to keep your current evidence. Continue?")) return;
    answerRequestIdRef.current += 1;
    answerAbortRef.current?.abort();
    answerAbortRef.current = null;
    setLoading(false);
    setDocuments(demoDocuments);
    setQuestion(suggested[0]);
    setResult(searchEvidence(suggested[0], demoDocuments));
    setAnswer("");
    setClaims([]);
    setProvider("extractive");
    setActiveHit(0);
    setSelectedGraphDoc("EV-001");
    setSelectedChronologyEvent(null);
    setUploadMessage(storageReady ? "Fictional demo workspace restored. Saving locally…" : "Fictional demo workspace restored for this session; local storage is unavailable.");
  }

  function exportWorkspaceBackup() {
    try {
      const backup = createWorkspaceBackup(documents);
      const blob = new Blob([backup], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = `forensicquery-workspace-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setUploadMessage("Workspace backup exported. Keep the JSON file somewhere private.");
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : "The workspace backup could not be created.");
    }
  }

  async function importWorkspaceBackup(file: File | null) {
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      setUploadMessage("The backup file exceeds the 12 MB import limit.");
      return;
    }
    if (!window.confirm("Importing this backup replaces the current workspace. Continue?")) return;
    try {
      const restored = parseWorkspaceBackup(await file.text());
      answerRequestIdRef.current += 1;
      answerAbortRef.current?.abort();
      answerAbortRef.current = null;
      setLoading(false);
      setDocuments(restored);
      setSelectedGraphDoc(restored[0]?.id ?? "");
      setSelectedChronologyEvent(null);
      setQuestion(suggested[0]);
      setResult(searchEvidence(suggested[0], restored));
      setAnswer("");
      setClaims([]);
      setProvider("extractive");
      setActiveHit(0);
      setUploadMessage(storageReady ? `Restored ${restored.length} evidence file(s). Saving locally…` : `Restored ${restored.length} evidence file(s) for this session; local storage is unavailable.`);
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : "The workspace backup could not be imported.");
    }
  }

  async function ask(value = question, sourceDocuments = documents) {
    if (!value.trim() || loading) return;
    const cleanQuestion = value.trim();
    const requestId = ++answerRequestIdRef.current;
    answerAbortRef.current?.abort();
    const controller = new AbortController();
    answerAbortRef.current = controller;
    setActiveHit(0);
    setCompareLeft(0);
    setCompareRight(1);
    setLoading(true);
    setAnswer("");
    setClaims([]);
    setProvider("extractive");
    try {
      const response = await fetch("/api/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ question: cleanQuestion, allowExternalSynthesis, documents: sourceDocuments.map((doc) => doc.pageTexts?.length ? { ...doc, text: "" } : doc) })
      });
      const payload = await response.json();
      if (requestId !== answerRequestIdRef.current) return;
      if (!response.ok) throw new Error(payload.error || "Unable to search evidence.");
      const hydratedHits = Array.isArray(payload.hits) ? payload.hits.map((hit: QueryResult["hits"][number]) => ({
        ...hit,
        document: sourceDocuments.find((document) => document.id === hit.document.id) ?? hit.document
      })) : [];
      setResult({ ...(payload as QueryResult), hits: hydratedHits });
      setAnswer(typeof payload.answer === "string" ? payload.answer : "No answer was returned.");
      setClaims(Array.isArray(payload.claims) ? payload.claims : []);
      setProvider(typeof payload.provider === "string" ? payload.provider : "extractive");
    } catch (error) {
      if (controller.signal.aborted || requestId !== answerRequestIdRef.current) return;
      setResult({ question: cleanQuestion, hits: [], status: "insufficient" });
      setAnswer(error instanceof Error ? error.message : "Unable to search evidence.");
    } finally {
      if (requestId === answerRequestIdRef.current) {
        setLoading(false);
        answerAbortRef.current = null;
      }
    }
  }

  const visibleDocs = showAll ? documents : documents.slice(0, 4);
  const selectedHit = result.hits[activeHit];
  const selectedSourceText = selectedHit
    ? selectedHit.document.pageTexts?.[Math.max(0, Number(selectedHit.location.match(/\d+/)?.[0] ?? 1) - 1)] ?? selectedHit.document.text
    : "";
  const qualityTerms = getEvidenceSearchTerms(result.question);
  const corpusTerms = new Set(documents.flatMap((doc) => getEvidenceSearchTerms(doc.pageTexts?.join(" ") ?? doc.text)));
  const retrievedTerms = new Set(result.hits.flatMap((hit) => getEvidenceSearchTerms(hit.excerpt)));
  const termsInRetrieved = qualityTerms.filter((term) => retrievedTerms.has(term));
  const termsNotFound = qualityTerms.filter((term) => !corpusTerms.has(term));
  const termsOutsideHits = qualityTerms.filter((term) => corpusTerms.has(term) && !retrievedTerms.has(term));
  const matchedSourceCount = new Set(result.hits.map((hit) => hit.document.id)).size;
  const topLexicalMatch = result.hits[0]?.score ?? 0;

  return (
    <main data-active-section={activeSection} className="min-h-screen w-full max-w-full overflow-x-clip">
      <header className="border-b border-[#d9d7ce] bg-[#f7f5ef]">
        <div className="flex w-full items-center justify-between px-4 py-4 sm:px-6 lg:px-8 2xl:px-10">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center bg-[#783d37] text-[#f7f5ef]"><Fingerprint size={20}/></div>
            <div><div className="text-[13px] font-black tracking-[.19em]">FORENSICQUERY</div><div className="eyebrow mt-1 text-[#62645d]">Evidence intelligence</div></div>
          </div>
          <nav aria-label="Main workspace" className="hidden items-center gap-1 lg:flex">{([{id:"overview",label:"Overview"},{id:"evidence",label:"Evidence"},{id:"analysis",label:"Analysis"},{id:"timeline",label:"Timeline"},{id:"review",label:"Review"}] as const).map((item) => <button key={item.id} type="button" onClick={() => setActiveSection(item.id)} aria-current={activeSection === item.id ? "page" : undefined} className={`rounded-md px-3 py-2 text-xs font-semibold transition ${activeSection === item.id ? "bg-[#eee8dd] text-[#783d37]" : "text-[#62645d] hover:bg-[#f0eee7] hover:text-[#242722]"}`}>{item.label}</button>)}</nav>
          <div className="hidden items-center gap-6 text-xs text-[#62645d] md:flex"><span className="flex items-center gap-2"><span className={`h-1.5 w-1.5 rounded-full ${storageStatus === "saved" ? "bg-[#65785a]" : storageStatus === "error" ? "bg-[#b47b36]" : "bg-[#b8a77e]"}`}/>{storageStatus === "saved" ? "SAVED LOCALLY" : storageStatus === "error" ? "LOCAL SAVE ISSUE" : "SAVING WORKSPACE"}</span><span>{isDemoWorkspace ? "FICTIONAL CASE / FQ-001" : "USER-SUPPLIED EVIDENCE / LOCAL WORKSPACE"}</span></div>
          <button type="button" onClick={() => document.getElementById("evidence-protocol-details")?.scrollIntoView({ behavior: "smooth", block: "center" })} className="flex items-center gap-2 border border-[#d9d7ce] px-3 py-2 text-xs font-semibold hover:bg-white"><ShieldCheck size={14}/> Evidence protocol</button>
        </div>
      </header>
          <nav aria-label="Main workspace" className="flex gap-1 overflow-x-auto border-t border-[#e4e1d8] px-3 py-2 lg:hidden">{([{id:"overview",label:"Overview"},{id:"evidence",label:"Evidence"},{id:"analysis",label:"Analysis"},{id:"timeline",label:"Timeline"},{id:"review",label:"Review"}] as const).map((item) => <button key={item.id} type="button" onClick={() => setActiveSection(item.id)} aria-current={activeSection === item.id ? "page" : undefined} className={`shrink-0 rounded-md px-3 py-2 text-xs font-semibold ${activeSection === item.id ? "bg-[#eee8dd] text-[#783d37]" : "text-[#62645d]"}`}>{item.label}</button>)}</nav>

      <div data-workspace-shell className="grid w-full min-w-0 grid-cols-1]">
        <aside data-section="evidence" className="min-w-0 border-b border-[#d9d7ce] bg-[#eae8e0] p-4 sm:p-5 lg:min-h-[calc(100vh-69px)] lg:border-b-0 lg:border-r lg:p-5 2xl:p-6">
          <div className="eyebrow text-[#68665e]">Workspace</div>
          <div className="mt-4 flex items-center gap-3 border-b border-[#d2d0c7] pb-5">
            <div className="flex h-10 w-10 items-center justify-center bg-[#d8d5ca] text-[#783d37]"><FolderOpen size={18}/></div>
            <div className="min-w-0"><div className="truncate text-sm font-bold">{workspaceName}</div><div className="mt-1 text-[11px] text-[#62645d]">{workspaceReference}</div></div>
          </div>
          <div className="mt-6 flex items-center justify-between"><span className="eyebrow text-[#68665e]">Evidence files</span><span className="text-xs tabular-nums text-[#62645d]">{documents.length.toString().padStart(2,"0")}</span></div>
          <div className="mt-3 space-y-1">
            {visibleDocs.map((doc) => <div key={doc.id} className="flex items-start justify-between gap-2 px-2 py-2.5 hover:bg-[#f2f0e9]"><div className="flex min-w-0 items-start gap-2.5"><FileText className="mt-0.5 shrink-0 text-[#68665e]" size={15}/><div className="min-w-0"><div className="truncate text-xs font-semibold">{doc.title}</div><div className="mt-1 text-[10px] text-[#68665e]">{doc.kind} · {doc.date}</div>{doc.contentHash ? <div className="mt-1 break-all text-[10px] text-[#68665e]">SHA-256 · {doc.contentHash.slice(0, 12)}…</div> : null}{doc.ocrPages?.length ? <div className="mt-1 text-[10px] font-semibold text-[#65785a]">OCR text · page(s) {doc.ocrPages.join(", ")}</div> : null}{doc.ocrConfidence && Object.entries(doc.ocrConfidence).some(([, confidence]) => confidence < 55) ? <div className="mt-1 text-[10px] font-semibold text-[#9a5b24]">Low OCR confidence · verify original</div> : null}{doc.pagesWithoutText?.length ? <div className="mt-1 text-[10px] font-semibold text-[#9a5b24]">No readable text · page(s) {doc.pagesWithoutText.join(", ")}</div> : null}</div></div><button type="button" onClick={() => removeEvidenceDocument(doc.id)} aria-label={`Remove ${doc.title} from workspace`} title="Remove from workspace" className="shrink-0 p-2 text-[#6e6a60] hover:bg-white hover:text-[#783d37]"><X size={12}/></button></div>)}
          </div>
          {documents.length > 4 && <button onClick={() => setShowAll(!showAll)} className="mt-2 flex items-center gap-1 px-2 text-[11px] font-semibold text-[#783d37]">{showAll ? "Show less" : "View all files"} <ChevronDown size={12}/></button>}
          <label className="mt-5 flex cursor-pointer items-center justify-center gap-2 border border-dashed border-[#b9b6aa] px-3 py-3 text-xs font-semibold text-[#55574f] transition hover:border-[#783d37] hover:bg-[#f2f0e9] focus-within:outline focus-within:outline-2 focus-within:outline-[#8b5e34] focus-within:outline-offset-2"><UploadCloud size={15}/> Add evidence files<input className="sr-only" type="file" multiple disabled={uploading || !workspaceReady} accept=".pdf,.txt,.md,.csv" onChange={(event) => { void handleFiles(event.target.files); event.currentTarget.value = ""; }}/></label>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">PDF up to 12 MB; text, Markdown and CSV up to 2 MB each. Maximum 60 files and 1.5 million extracted characters per workspace.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={exportWorkspaceBackup} disabled={!workspaceReady || !documents.length} className="flex items-center justify-center gap-2 border border-[#d9d7ce] bg-[#f2f0e9] px-2 py-2.5 text-[10px] font-semibold hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"><Download size={13}/> Export backup</button>
            <button type="button" onClick={() => backupInputRef.current?.click()} disabled={!workspaceReady} className="flex items-center justify-center gap-2 border border-[#d9d7ce] bg-[#f2f0e9] px-2 py-2.5 text-[10px] font-semibold hover:bg-white"><FileUp size={13}/> Import backup</button>
            <input ref={backupInputRef} type="file" accept=".json,application/json" disabled={!workspaceReady} className="hidden" onChange={(event) => { void importWorkspaceBackup(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }}/>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">Backups include full document text. Store them privately. Import replaces the current workspace.</p>
          <button type="button" onClick={resetToDemoWorkspace} disabled={!workspaceReady} className="mt-2 w-full border border-[#d9d7ce] px-2 py-2 text-[10px] font-semibold text-[#783d37] hover:bg-white disabled:cursor-not-allowed disabled:opacity-50">Reset to fictional demo workspace</button>
          <div className="mt-3 border border-[#d9d7ce] bg-[#f2f0e9] p-3" role="status" aria-live="polite">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#58664f]">{storageStatus === "saved" ? "Saved on this device" : storageStatus === "error" ? "Local storage needs attention" : "Local workspace storage"}</div>
            <p className="mt-1 text-[10px] leading-relaxed text-[#62645d]">{storageMessage || (storageStatus === "saved" ? "Your evidence is stored in this browser only. It is not uploaded for storage or synced to an account." : storageStatus === "error" ? "Your current session remains available, but changes may not survive a refresh." : "Restoring or saving this workspace in your browser…")}</p>
            {storageStatus === "error" && <button type="button" onClick={() => void discardSavedWorkspace()} className="mt-2 border border-[#b47b36] px-2 py-1.5 text-[10px] font-semibold text-[#8b642f] hover:bg-white">Discard saved workspace and start fresh</button>}
          </div>
          <label className="mt-3 flex items-start gap-2 border border-[#d9d7ce] bg-[#f2f0e9] p-3 text-[10px] leading-relaxed text-[#55574f]"><input type="checkbox" className="mt-0.5 accent-[#783d37]" checked={allowExternalSynthesis} onChange={(event) => setAllowExternalSynthesis(event.target.checked)}/><span><strong>Allow external AI synthesis (optional).</strong> When enabled, retrieved excerpts, source labels and locations, and your question are sent to Google Gemini for drafting. Leave this off to use evidence-only processing without Gemini. Do not submit confidential or sensitive records unless you are authorised to share them with that provider.</span></label>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">Submitting a question sends your session evidence to the application server for retrieval. Gemini receives retrieved excerpts and their source references only when you enable external synthesis.</p>
          {uploading && <p role="status" aria-live="polite" className="mt-2 text-[10px] font-semibold text-[#783d37]">Reading selected evidence…</p>}{ocrStatus && <p role="status" aria-live="polite" className="mt-2 text-[10px] leading-5 text-[#783d37]">{ocrStatus}</p>}
          {uploadMessage && <p role="status" aria-live="polite" className="mt-2 break-words text-[10px] leading-5 text-[#8b642f]">{uploadMessage}</p>}
          <div className="mt-8 border-t border-[#d2d0c7] pt-5">
            <div className="eyebrow text-[#68665e]">Case overview</div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="bg-[#f2f0e9] p-3"><div className="text-xl font-semibold tabular-nums">{documents.length}</div><div className="mt-1 text-[10px] text-[#62645d]">Sources</div></div>
              <div className="bg-[#f2f0e9] p-3"><div className="text-xl font-semibold tabular-nums">{uploadCount}</div><div className="mt-1 text-[10px] text-[#62645d]">Your files</div></div>
            </div>
          </div>
          <div className="mt-8 flex items-start gap-2 border-l-2 border-[#b47b36] pl-3 text-[10px] leading-relaxed text-[#62645d]"><CircleHelp size={13} className="mt-0.5 shrink-0"/> Demo records are fictional. Search results are retrieval matches, not findings of fact.</div>
        </aside>

        <section className="min-w-0 w-full px-4 py-7 sm:px-6 sm:py-8 lg:px-7 lg:py-9 2xl:px-10 2xl:py-10">
          <div data-section="overview" className="paper-grid relative overflow-hidden border-b border-[#d9d7ce] pb-8">
            <div className="relative z-10 max-w-3xl">
              <div className="eyebrow flex items-center gap-2 text-[#783d37]"><span className="h-px w-7 bg-[#783d37]"/> Investigation workspace / 01</div>
              <h1 className="serif mt-5 text-5xl leading-[.98] tracking-[-.045em] md:text-7xl">The truth is<br/><span className="italic text-[#783d37]">in the evidence.</span></h1>
              <p className="mt-5 max-w-xl text-sm leading-6 text-[#62645d]">Ask questions across fragmented case files. Follow every answer to its source. Know when the record doesn't give you enough.</p>
            </div>
            <div className="absolute right-2 top-4 hidden h-36 w-36 items-center justify-center rounded-full border border-[#d9d7ce] md:flex"><div className="absolute h-28 w-28 rounded-full border border-dashed border-[#c5c1b5]"/><Fingerprint size={48} strokeWidth={0.8} className="text-[#b8b3a6]"/><span className="absolute bottom-0 bg-[#f2f0e9] px-2 eyebrow text-[#68665e]">FQ / 001</span></div>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            {[{label:"Evidence sources",value:documents.length,detail:"Indexed in this workspace"},{label:"Timeline entries",value:chronology.events.length,detail:"Explicit recorded times"},{label:"Review signals",value:reviewSignals.length,detail:"Automated prompts to inspect"}].map((item) => <div key={item.label} className="border border-[#dedbd1] bg-[#fbfaf6] p-4"><div className="text-2xl font-semibold tabular-nums">{item.value}</div><div className="mt-1 text-xs font-semibold">{item.label}</div><div className="mt-1 text-[10px] text-[#6d7068]">{item.detail}</div></div>)}
          </div>

          <section data-section="timeline" className="mt-7 border-t border-[#d9d7ce] pt-7">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="eyebrow text-[#783d37]">{isDemoWorkspace ? "Northbridge / 14 October 2026" : "User-supplied evidence / recorded dates"}</div>
                <h2 className="serif mt-2 text-3xl tracking-tight">Evidence timeline</h2>
                <p className="mt-2 max-w-xl text-xs leading-5 text-[#62645d]">A source-led sequence of recorded entries. Scroll horizontally to explore; close timestamps remain distinct where the records disagree.</p>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#68665e]">Scroll to explore&nbsp; →</div>
            </div>
            <div className="mt-6 w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain pb-4">
              <div className="relative flex min-w-max gap-3">
                <div className="absolute left-5 right-5 top-4 h-px bg-[#c9c6ba]"/>
                {(showAllTimeline ? chronology.events : chronology.events.slice(0, 100)).map((event) => (
                  <button key={event.id} onClick={() => { setSelectedChronologyEvent(event.id); setSelectedGraphDoc(event.sourceId); }} aria-pressed={selectedChronologyEvent === event.id} className={`relative w-[270px] shrink-0 snap-start border p-4 pt-9 text-left transition ${selectedChronologyEvent === event.id ? "border-[#783d37] bg-[#f8f7f2] shadow-[0_5px_18px_rgba(32,34,31,.08)]" : "border-[#d9d7ce] bg-[#f8f7f2] hover:border-[#a49c8c]"}`}>
                    <span className={`absolute left-4 top-[11px] z-10 h-2.5 w-2.5 rounded-full ring-4 ring-[#f2f0e9] ${event.uncertain ? "bg-[#b47b36]" : "bg-[#783d37]"}`}/>
                    <div className="flex items-center justify-between gap-2"><span className="text-sm font-bold tabular-nums">{event.timeLabel}</span>{event.uncertain && <span className="text-[10px] font-bold uppercase tracking-wider text-[#946b32]">Uncertain time</span>}</div>
                    <h3 className="serif mt-3 text-xl leading-snug">{event.title}</h3>
                    <p className="mt-2 min-h-[60px] text-xs leading-5 text-[#62645d]">{event.excerpt}</p>
                    <div className="mt-4 flex items-center justify-between border-t border-[#e3e1d8] pt-3"><span className="text-[10px] text-[#68665e]">{event.eventDate} · {event.location}</span><span className="eyebrow text-[#783d37]">{event.sourceId}</span></div>
                  </button>
                ))}
                {chronology.events.length === 0 && <div className="w-full border border-dashed border-[#c9c6ba] p-6 text-xs text-[#62645d]">No explicit clock times were detected in the indexed documents. The source text remains available below.</div>}
                {chronology.events.length > 100 && <button type="button" onClick={() => setShowAllTimeline((value) => !value)} className="shrink-0 self-start border border-[#d9d7ce] bg-[#f8f7f2] px-4 py-3 text-xs font-semibold text-[#783d37]">{showAllTimeline ? "Show first 100 entries" : `Show all ${chronology.events.length} entries`}</button>}
              </div>
            </div>
            {selectedTimelineEvent && <div className="mt-2 border border-[#d9d7ce] bg-[#f8f7f2] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="eyebrow text-[#783d37]">Selected chronology entry / {selectedTimelineEvent.sourceId}</div><span className="text-[10px] text-[#68665e]">{selectedTimelineEvent.sourceTitle} · {selectedTimelineEvent.location}</span></div>
              <p className="mt-2 text-xs leading-5 text-[#55574f]">“{selectedTimelineEvent.excerpt}”</p>
              <p className="mt-2 text-[10px] text-[#68665e]">Event date noted in passage: {selectedTimelineEvent.eventDate}. Source file date: {selectedTimelineEvent.sourceDate}. This entry is shown as written in its source, not as an independently verified event.</p>
            </div>}
            {chronology.approximate.length > 0 && <div className="mt-3 border border-[#d9d7ce] bg-[#eeece4] p-4">
              <div className="eyebrow text-[#8b642f]">Approximate / no clock time stated</div>
              <p className="mt-1 text-[10px] leading-5 text-[#62645d]">These passages contain relative time language but no precise clock time. They are kept separate rather than assigned an invented position.</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">{chronology.approximate.map((mention) => <button key={mention.id} onClick={() => setSelectedGraphDoc(mention.sourceId)} className="border-l-2 border-[#b47b36] bg-[#f8f7f2] p-3 text-left hover:bg-white"><div className="text-[10px] font-bold text-[#783d37]">{mention.sourceId} · {mention.location}</div><p className="mt-1 text-xs leading-5 text-[#55574f]">{mention.excerpt}</p><div className="mt-1 text-[10px] text-[#68665e]">{mention.sourceTitle}</div></button>)}</div>
            </div>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] leading-5 text-[#68665e]"><span>{chronology.events.length} timed entries · {chronology.approximate.length} approximate mentions · {documents.length} indexed sources</span><span>Chronology follows source dates and recorded times, not inferred event causation.</span></div>
          </section>

          {(reviewSignals.length > 0 || evidenceReview.analysisTruncated) && <section data-section="review" className="mt-5 border border-[#d9c9aa] bg-[#f6f0e5] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[#8b642f]"><AlertTriangle size={16}/><span className="eyebrow">Evidence review / needs attention</span></div>
              <span className="text-[10px] uppercase tracking-[.12em] text-[#8b642f]">{reviewSignals.length} review signal{reviewSignals.length === 1 ? "" : "s"}</span>
            </div>
            <h2 className="serif mt-2 text-2xl">Details that may not line up.</h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[#777064]">These are automated review prompts, not confirmed contradictions. Current rules focus on alerts, alarms, inspections, sensors and maintenance terms; unrelated records can still require human filtering. Compare the original records before drawing conclusions.</p>
            {(evidenceReview.omittedCount > 0 || evidenceReview.analysisTruncated) && <p role="status" className="mt-3 border-l-2 border-[#b47b36] bg-[#faf7f0] px-3 py-2 text-xs leading-5 text-[#8b642f]">{evidenceReview.omittedCount > 0 ? `Showing the first 12 review signals. ${evidenceReview.omittedCount} additional signal(s) were detected but omitted from this view. ` : ""}{evidenceReview.analysisTruncated ? "Candidate analysis reached its safety limit; some possible pairs were not evaluated. Narrow the workspace to inspect further." : "Narrow the workspace or review the source files to inspect further."}</p>}
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {reviewSignals.map((signal) => <article key={signal.id} className="border border-[#dfd2bb] bg-[#faf7f0] p-4">
                <div className="flex items-center justify-between gap-2"><span className="eyebrow text-[#8b642f]">{signal.kind === "time-variance" ? "Time variance" : "Status conflict"}</span><span className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">Review</span></div>
                <h3 className="serif mt-2 text-xl">{signal.title}</h3>
                <p className="mt-2 text-xs leading-5 text-[#6f6a60]">{signal.explanation}</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {signal.sources.map((source) => <div key={source.id + source.excerpt} className="border-l-2 border-[#b47b36] pl-3">
                    <div className="text-[10px] font-bold text-[#783d37]">{source.id} · {source.location}</div>
                    <p className="mt-1 text-[11px] leading-5 text-[#55574f]">{source.excerpt}</p>
                    <div className="mt-1 text-[10px] text-[#68665e]">{source.title}</div>
                  </div>)}
                </div>
              </article>)}
            </div>
          </section>}
          <section data-section="review" className="mt-8 border border-[#d9d7ce] bg-[#eeece4] p-5 md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="eyebrow text-[#783d37]">Source connections / relationship map</div>
                <h2 className="serif mt-2 text-3xl tracking-tight">Evidence relationship explorer</h2>
                <p className="mt-2 max-w-2xl text-xs leading-5 text-[#62645d]">Explore which records are connected by an automated review signal. A connection means the records share a review topic, not that one caused or confirms the other.</p>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[#68665e]"><span className="h-2 w-2 rounded-full bg-[#b47b36]"/> Potential discrepancy</div>
            </div>
            <div className="mt-5 max-w-full overflow-x-auto overscroll-x-contain">
              <div className="relative" style={{ minWidth: `${Math.max(680, documents.length * 140 + Math.max(0, documents.length - 1) * 12)}px` }}>
                <svg viewBox="0 0 1000 250" className="pointer-events-none absolute inset-0 h-[250px] w-full" role="img" aria-label="Potential review relationships between evidence documents">
                  {reviewSignals.map((signal, signalIndex) => {
                    const ids = signal.sources.map((source) => source.id);
                    const positions: Record<string, number> = {};
                    const count = Math.max(1, documents.length);
                    const gridWidth = Math.max(680, count * 140 + Math.max(0, count - 1) * 12);
                    const gapUnits = 12 * 1000 / gridWidth;
                    const columnWidth = (1000 - Math.max(0, count - 1) * gapUnits) / count;
                    documents.forEach((doc, index) => { positions[doc.id] = (index + 0.5) * columnWidth + index * gapUnits; });
                    const x1 = positions[ids[0]];
                    const x2 = positions[ids[1]];
                    if (x1 === undefined || x2 === undefined) return null;
                    const mid = (x1 + x2) / 2;
                    const curveY = 24 + (signalIndex % 3) * 24;
                    const label = signal.title.length > 25 ? signal.title.slice(0, 22) + "…" : signal.title;
                    return <g key={signal.id}>
                      <path d={`M ${x1} 116 Q ${mid} ${curveY} ${x2} 116`} fill="none" stroke="#b47b36" strokeWidth="2" strokeDasharray="5 6" opacity=".85"/>
                      <circle cx={x1} cy="116" r="4" fill="#b47b36"/><circle cx={x2} cy="116" r="4" fill="#b47b36"/>
                      <rect x={mid-76} y={Math.max(2,curveY-14)} width="152" height="20" rx="10" fill="#eee9dc" stroke="#d8c9aa"/>
                      <text x={mid} y={Math.max(15,curveY)} textAnchor="middle" fontSize="10" fill="#87652f">{label}</text>
                    </g>;
                  })}
                </svg>
                <div className="relative grid min-h-[250px] items-start gap-3" style={{gridTemplateColumns:`repeat(${Math.max(1,documents.length)}, minmax(140px,1fr))`}}>
                  {documents.map((doc,index) => {
                    const connections = reviewSignals.filter((signal) => signal.sources.some((source) => source.id === doc.id));
                    return <button key={doc.id} onClick={() => setSelectedGraphDoc(doc.id)} aria-pressed={selectedGraphDoc === doc.id} className={`relative z-10 mt-[104px] min-w-0 border p-3 text-left transition ${selectedGraphDoc === doc.id ? "border-[#783d37] bg-[#faf8f2] shadow-[0_5px_18px_rgba(32,34,31,.08)]" : "border-[#d2d0c7] bg-[#f5f3ec] hover:border-[#a49c8c]"}`}>
                      <div className="flex items-center justify-between gap-1"><span className="eyebrow text-[#783d37]">{doc.id}</span><span className={`h-2 w-2 rounded-full ${connections.length ? "bg-[#b47b36]" : "bg-[#9b9b8e]"}`}/></div>
                      <div className="mt-2 line-clamp-2 text-xs font-bold leading-5">{doc.title}</div>
                      <div className="mt-2 flex items-center justify-between gap-2"><span className="truncate text-[10px] text-[#68665e]">{doc.kind}</span><span className="shrink-0 text-[10px] font-bold text-[#8b642f]">{connections.length} link{connections.length===1?"":"s"}</span></div>
                    </button>;
                  })}
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#d7d4c9] pt-3">
              <p className="text-[10px] leading-5 text-[#68665e]">{reviewSignals.length} review-linked relationship{reviewSignals.length === 1 ? "" : "s"} · {documents.length} indexed sources</p>
              <p className="text-[10px] text-[#68665e]">Select a source to inspect its context</p>
            </div>
            {(() => {
              const selected = documents.find((doc) => doc.id === selectedGraphDoc) ?? documents[0];
              if (!selected) return null;
              const related = reviewSignals.filter((signal) => signal.sources.some((source) => source.id === selected.id));
              return <div className="mt-4 grid gap-4 border-t border-[#d7d4c9] pt-4 md:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)]">
                <div>
                  <div className="eyebrow text-[#783d37]">Selected source / {selected.id}</div>
                  <h3 className="serif mt-2 text-xl">{selected.title}</h3>
                  <p className="mt-1 text-[11px] text-[#68665e]">{selected.kind} · {selected.date}</p>
                  <div className="mt-3 space-y-2">
                    {related.length ? related.map((signal) => <div key={signal.id} className="border-l-2 border-[#b47b36] bg-[#f6f0e5] p-3"><div className="text-[10px] font-bold text-[#8b642f]">{signal.title}</div><p className="mt-1 text-[11px] leading-5 text-[#6f6a60]">{signal.explanation}</p><div className="mt-2 text-[10px] text-[#8b642f]">Also linked: {signal.sources.filter((source) => source.id !== selected.id).map((source) => source.id).join(", ")}</div></div>) : <p className="text-xs leading-5 text-[#62645d]">No automated review link is currently associated with this source. This does not mean the document is unrelated to the case.</p>}
                  </div>
                </div>
                <div className="bg-[#f8f7f2] p-4">
                  <div className="eyebrow text-[#68665e]">Original extracted context</div>
                  {(selected.pageTexts?.length ? selected.pageTexts : [selected.text]).map((page,index) => <details key={index} open={index===0} className="mt-2 border-b border-[#e3e0d6] pb-2 last:border-0"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[#77766d]"><span>{selected.pageTexts?.length ? `Page ${index+1}` : "Full text"}</span><span className="text-[#6e6a60]">View context +</span></summary><p className="whitespace-pre-wrap border-l border-[#c7c2b5] pl-3 text-xs leading-5 text-[#55574f]">{page}</p></details>)}
                </div>
              </div>;
            })()}
          </section>
          <div data-section="analysis" className="mt-8 grid min-w-0 gap-6 2xl:gap-8 xl:grid-cols-[minmax(0,1.15fr)_minmax(280px,.85fr)] 2xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)]">
            <div>
              <div className="flex items-center justify-between"><div className="eyebrow text-[#68665e]">Interrogate the record</div><div className="text-[10px] text-[#68665e]">NATURAL LANGUAGE SEARCH</div></div>
              <div className="mt-3 border border-[#c9c6ba] bg-[#f8f7f2] p-2 shadow-[0_8px_30px_rgba(32,34,31,.04)] focus-within:border-[#783d37]">
                <div className="flex items-start gap-3 px-2 pt-2"><Search className="mt-1 text-[#783d37]" size={18}/><input ref={inputRef} aria-label="Ask a question across all evidence files" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) ask(); }} placeholder="Ask a question across all case files..." className="min-h-12 w-full bg-transparent text-sm outline-none placeholder:text-[#77756d]"/></div>
                <div className="mt-3 flex items-center justify-between border-t border-[#e3e1d8] px-2 pt-2"><span className="text-[10px] text-[#68665e]">Searching {documents.length} indexed sources</span><button disabled={loading} onClick={() => void ask()} className="flex items-center gap-2 bg-[#783d37] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#5f302c] disabled:cursor-wait disabled:opacity-60">{loading ? "Searching..." : "Search evidence"} <ArrowUpRight size={14}/></button></div>
              </div>
              <div className="mt-4"><div className="eyebrow text-[#68665e]">Suggested questions</div><div className="mt-2 flex gap-2 overflow-x-auto pb-2">{suggested.map((item) => <button key={item} onClick={() => { setQuestion(item); ask(item); }} className="shrink-0 whitespace-nowrap border border-[#d9d7ce] px-3 py-2 text-left text-[11px] text-[#65665e] transition hover:border-[#783d37] hover:text-[#783d37]">{item}</button>)}</div></div>

              <div className="mt-9" aria-live="polite" aria-atomic="true">
                <div className="flex items-center justify-between border-b border-[#d9d7ce] pb-3"><div className="eyebrow text-[#68665e]">Query response</div><div className="flex items-center gap-1.5 text-[10px] text-[#68665e]"><Sparkles size={12}/> Retrieval engine</div></div>
                {loading ? <div className="my-5 border border-[#d9d7ce] bg-[#f8f7f2] p-5"><div className="text-xs font-bold text-[#783d37]">Searching across {documents.length} evidence sources...</div><p className="mt-2 text-xs text-[#62645d]">Retrieving passages and checking whether the record supports an answer.</p></div> : result.status === "supported" ? <div className="py-5">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#58664f]"><ShieldCheck size={15}/> Relevant evidence located</div>
                  <p className="serif mt-3 text-2xl leading-snug">{claims.length ? "Source-linked statements for human review." : answer || `The records contain ${result.hits.length} relevant passages for this question.`}</p><div className="mt-2 text-[10px] uppercase tracking-[.14em] text-[#68665e]">Answer mode · {provider === "gemini-review-required" ? "Gemini synthesis · human review required" : provider === "extractive-fallback" ? "Evidence-only fallback" : "Evidence-only answer"}</div>{claims.length > 0 && <div className="mt-4 space-y-3">{claims.map((claim, index) => <div key={index} className="border-l-2 border-[#b47b36] pl-3"><p className="text-xs leading-5 text-[#41433d]">{claim.text}</p><div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-[10px] font-bold uppercase tracking-[.12em] text-[#68665e]">Trace to source</span>{claim.evidence.map((evidence, evidenceIndex) => { const hitIndex = result.hits.findIndex((hit) => hit.document.id === evidence.sourceId && hit.location === evidence.location && hit.excerpt === evidence.excerpt); return <button key={evidence.sourceId + evidence.location + evidenceIndex} disabled={hitIndex < 0} onClick={() => { if (hitIndex >= 0) { setActiveHit(hitIndex); sourceContextRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); } }} className="inline-flex items-center gap-1 border border-[#d9d7ce] bg-[#f8f7f2] px-2 py-1 text-[10px] font-bold text-[#783d37] transition hover:border-[#783d37] disabled:opacity-40">{evidence.sourceId} · {evidence.location} <ArrowUpRight size={10}/></button>; })}</div></div>)}</div>}
                  <p className="mt-3 max-w-2xl text-xs leading-5 text-[#62645d]">The excerpts below are the source material retrieved by the search. Review the original context before drawing conclusions. A retrieval match is not proof that a claim is true.</p>
                  <div className="mt-6 space-y-3">{result.hits.map((hit, index) => <button key={hit.document.id + index} onClick={() => setActiveHit(index)} className={`block w-full border p-4 text-left transition ${activeHit === index ? "border-[#783d37] bg-[#f8f7f2]" : "border-[#d9d7ce] bg-transparent hover:bg-[#eeece4]"}`}>
                    <div className="flex items-center justify-between gap-3"><span className="eyebrow text-[#783d37]">Source {String(index + 1).padStart(2,"0")} / {hit.document.id}</span><span className="text-[10px] text-[#68665e]">{hit.document.title} · {hit.location}{hit.document.ocrPages?.includes(Number(hit.location.match(/\d+/)?.[0] ?? 0)) ? " · OCR-derived" : ""}</span></div>
                    <p className="mt-3 text-sm leading-6 text-[#41433d]">“{hit.excerpt}”</p>
                    <div className="mt-3 flex items-center justify-between"><span className="text-[10px] text-[#68665e]">Lexical relevance · {(hit.score * 100).toFixed(0)}%</span><span className="flex items-center gap-1 text-[10px] font-bold text-[#783d37]">Inspect source <ArrowUpRight size={12}/></span></div>
                  </button>)}</div>
                  {selectedHit && <div ref={sourceContextRef} tabIndex={-1} className="mt-4 scroll-mt-6 border border-[#d9d7ce] bg-[#f8f7f2] p-4 outline-none focus-visible:ring-2 focus-visible:ring-[#783d37]"><div className="eyebrow text-[#783d37]">Original source context</div><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><div className="text-xs font-bold">{selectedHit.document.title}</div><div className="text-[10px] text-[#68665e]">{selectedHit.location} · {selectedHit.document.kind}</div></div><p className="mt-3 whitespace-pre-wrap text-xs leading-6 text-[#55574f]">{selectedSourceText}</p><div className="mt-3 border-t border-[#e3e1d8] pt-2 text-[10px] text-[#68665e]">Original extracted text · Spacing may be normalized in retrieved excerpts. Compare this context with the cited passage above.</div></div>}
                  {result.hits.length >= 2 && <section className="mt-8 border border-[#c9c6ba] bg-[#eeece4] p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><div className="eyebrow text-[#783d37]">Side-by-side source review</div><h3 className="serif mt-2 text-2xl">Compare retrieved passages.</h3><p className="mt-1 max-w-xl text-xs leading-5 text-[#62645d]">Place two retrieved records beside each other. Compare wording and context yourself; similarity or difference is not a finding of fact.</p></div>
                      <span className="border border-[#d5c9b4] bg-[#f8f7f2] px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">Manual review</span>
                    </div>
                    <div className="mt-4 grid gap-3 lg:grid-cols-2">
                      {[{label:"Record A",value:compareLeft,onChange:setCompareLeft},{label:"Record B",value:compareRight,onChange:setCompareRight}].map((choice) => {
                        const hit = result.hits[choice.value] ?? result.hits[0];
                        return <article key={choice.label} className="min-w-0 border border-[#d9d7ce] bg-[#f8f7f2] p-4">
                          <label className="eyebrow text-[#68665e]" htmlFor={choice.label === "Record A" ? "compare-record-a" : "compare-record-b"}>{choice.label} / Select source</label>
                          <select id={choice.label === "Record A" ? "compare-record-a" : "compare-record-b"} value={choice.value} onChange={(event) => choice.onChange(Number(event.target.value))} className="mt-2 w-full min-w-0 border border-[#d9d7ce] bg-white px-3 py-2 text-xs outline-none focus:border-[#783d37]">
                            {result.hits.map((option,index) => <option key={option.document.id + index} value={index}>{option.document.id} · {option.document.title} · {option.location}</option>)}
                          </select>
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#e3e1d8] pb-3"><span className="text-xs font-bold text-[#783d37]">{hit.document.id}</span><span className="text-[10px] text-[#68665e]">{hit.location} · {hit.document.kind}</span></div>
                          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#41433d]">“{hit.excerpt}”</p>
                          <div className="mt-4 border-t border-[#e3e1d8] pt-3"><div className="eyebrow text-[#68665e]">Source record</div><div className="mt-1 text-xs font-semibold">{hit.document.title}</div><div className="mt-1 text-[10px] text-[#68665e]">{hit.document.date} · Retrieved passage · {(hit.score * 100).toFixed(0)}% lexical relevance</div><button onClick={() => { setActiveHit(choice.value); sourceContextRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); sourceContextRef.current?.focus({ preventScroll: true }); }} className="mt-3 text-[10px] font-bold text-[#783d37] underline underline-offset-4 hover:text-[#5f302c]">Open in source context ↓</button></div>
                        </article>;
                      })}
                    </div>
                    {compareLeft === compareRight && <p className="mt-3 text-[10px] text-[#8b642f]">Both columns currently show the same retrieved passage. Choose a different source in one column to compare records.</p>}
                    <p className="mt-3 border-t border-[#d7d4c9] pt-3 text-[10px] leading-5 text-[#68665e]">ForensicQuery displays retrieved text and source metadata only. It does not automatically decide whether records agree, conflict, or describe the same event.</p>
                  </section>}
                </div> : <div className="my-5 border border-[#d8c6a9] bg-[#f6f0e5] p-5"><div className="flex items-center gap-2 text-xs font-bold text-[#8b642f]"><CircleHelp size={16}/> Insufficient evidence</div><p className="serif mt-3 text-2xl">The record doesn't support a reliable answer yet.</p><p className="mt-2 text-xs leading-5 text-[#62645d]">{answer || "No passage met the current retrieval threshold. Try a different wording or add more source documents. ForensicQuery will not fill gaps with guesses."}</p></div>}
              </div>
            </div>

            <aside className="space-y-7">
              <div className="border border-[#c9c6ba] bg-[#f8f7f2] p-5">
                <div className="flex items-center justify-between gap-3"><div className="eyebrow text-[#783d37]">Evidence quality / live audit</div><span className="text-[10px] font-bold uppercase tracking-wider text-[#68665e]">Live audit</span></div>
                <h2 className="serif mt-3 text-2xl">What the record covers.</h2>
                <p className="mt-1 text-[11px] leading-5 text-[#62645d]">A transparent view of retrieval coverage, not a verdict on accuracy or truth.</p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{matchedSourceCount}<span className="text-sm text-[#6e6a60]">/{documents.length}</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Sources with passages</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{Math.round(topLexicalMatch * 100)}<span className="text-sm text-[#6e6a60]">%</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Top lexical match</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{termsInRetrieved.length}<span className="text-sm text-[#6e6a60]">/{qualityTerms.length}</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Query terms in hits</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{reviewSignals.length}</div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Workspace flags</div></div>
                </div>
                <div className="mt-4 space-y-3 border-t border-[#e3e1d8] pt-3">
                  <div><div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold uppercase tracking-wider text-[#58664f]">Located in retrieved passages</span><span className="text-[10px] tabular-nums text-[#62645d]">{termsInRetrieved.length}</span></div><div className="mt-2 flex flex-wrap gap-1.5">{termsInRetrieved.length ? termsInRetrieved.map((term) => <span key={term} className="border border-[#d5ddcf] bg-[#eef1e9] px-2 py-1 text-[10px] text-[#58664f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">No key query terms matched yet.</span>}</div></div>
                  <div><div className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">In files, outside retrieved passages</div><div className="mt-2 flex flex-wrap gap-1.5">{termsOutsideHits.length ? termsOutsideHits.map((term) => <span key={term} className="border border-[#e2d5bf] bg-[#f6f0e5] px-2 py-1 text-[10px] text-[#8b642f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">None detected.</span>}</div></div>
                  <div><div className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">No lexical match in indexed text</div><div className="mt-2 flex flex-wrap gap-1.5">{termsNotFound.length ? termsNotFound.map((term) => <span key={term} className="border border-[#e2d5bf] bg-[#f6f0e5] px-2 py-1 text-[10px] text-[#8b642f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">All extracted query terms appear somewhere in the indexed text.</span>}</div></div>
                </div>
                <div className="mt-4 border-t border-[#e3e1d8] pt-3 text-[10px] leading-5 text-[#68665e]">Term coverage uses conservative word-form normalization (for example, “documented” can match “document”). “No lexical match” means no matching word form was found, not that the underlying concept or event is absent. Review flags are heuristic prompts, not confirmed contradictions. Lexical relevance is not calibrated confidence, corroboration, or proof.</div>
              </div>
              <div id="evidence-protocol-details" className="border border-[#d9d7ce] bg-[#eae8e0] p-5">
                <div className="flex items-center justify-between"><div className="eyebrow text-[#68665e]">Evidence protocol</div><ShieldCheck size={16} className="text-[#58664f]"/></div>
                <h2 className="serif mt-3 text-2xl">Trace every claim.</h2>
                <div className="mt-4 space-y-3">
                  {[["01","Source-linked","Every result points to a named evidence file."],["02","Context preserved","Extracted passages remain traceable and inspectable."],["03","Uncertainty visible","Missing support is reported, not invented."]].map(([n,title,desc]) => <div key={n} className="flex gap-3 border-t border-[#d2d0c7] pt-3"><span className="eyebrow text-[#6e6a60]">{n}</span><div><div className="text-xs font-bold">{title}</div><div className="mt-1 text-[11px] leading-5 text-[#62645d]">{desc}</div></div></div>)}
                </div>
              </div>
<div className="flex items-start gap-3 bg-[#20221f] p-5 text-[#f2f0e9]"><BookOpen size={17} className="mt-0.5 shrink-0 text-[#d4b88d]"/><div><div className="eyebrow text-[#d4b88d]">Investigator's note</div><p className="serif mt-2 text-lg leading-snug">A source can tell you what was recorded. It cannot, by itself, tell you what happened.</p></div></div>
            </aside>
          </div>
          <footer className="mt-12 flex flex-col justify-between gap-2 border-t border-[#d9d7ce] py-5 text-[10px] text-[#68665e] md:flex-row"><span>FORENSICQUERY / EVIDENCE, NOT ASSUMPTIONS</span><span>{isDemoWorkspace ? "DEMONSTRATION ENVIRONMENT · FICTIONAL CASE DATA" : "LOCAL WORKSPACE · USER-SUPPLIED SOURCE MATERIAL"}</span></footer>
        </section>
      </div>
    </main>
  );
} lg:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[270px_minmax(0,1fr)]">
        <aside data-section="evidence" className="min-w-0 border-b border-[#d9d7ce] bg-[#eae8e0] p-4 sm:p-5 lg:min-h-[calc(100vh-69px)] lg:border-b-0 lg:border-r lg:p-5 2xl:p-6">
          <div className="eyebrow text-[#68665e]">Workspace</div>
          <div className="mt-4 flex items-center gap-3 border-b border-[#d2d0c7] pb-5">
            <div className="flex h-10 w-10 items-center justify-center bg-[#d8d5ca] text-[#783d37]"><FolderOpen size={18}/></div>
            <div className="min-w-0"><div className="truncate text-sm font-bold">{workspaceName}</div><div className="mt-1 text-[11px] text-[#62645d]">{workspaceReference}</div></div>
          </div>
          <div className="mt-6 flex items-center justify-between"><span className="eyebrow text-[#68665e]">Evidence files</span><span className="text-xs tabular-nums text-[#62645d]">{documents.length.toString().padStart(2,"0")}</span></div>
          <div className="mt-3 space-y-1">
            {visibleDocs.map((doc) => <div key={doc.id} className="flex items-start justify-between gap-2 px-2 py-2.5 hover:bg-[#f2f0e9]"><div className="flex min-w-0 items-start gap-2.5"><FileText className="mt-0.5 shrink-0 text-[#68665e]" size={15}/><div className="min-w-0"><div className="truncate text-xs font-semibold">{doc.title}</div><div className="mt-1 text-[10px] text-[#68665e]">{doc.kind} · {doc.date}</div>{doc.contentHash ? <div className="mt-1 break-all text-[10px] text-[#68665e]">SHA-256 · {doc.contentHash.slice(0, 12)}…</div> : null}{doc.ocrPages?.length ? <div className="mt-1 text-[10px] font-semibold text-[#65785a]">OCR text · page(s) {doc.ocrPages.join(", ")}</div> : null}{doc.ocrConfidence && Object.entries(doc.ocrConfidence).some(([, confidence]) => confidence < 55) ? <div className="mt-1 text-[10px] font-semibold text-[#9a5b24]">Low OCR confidence · verify original</div> : null}{doc.pagesWithoutText?.length ? <div className="mt-1 text-[10px] font-semibold text-[#9a5b24]">No readable text · page(s) {doc.pagesWithoutText.join(", ")}</div> : null}</div></div><button type="button" onClick={() => removeEvidenceDocument(doc.id)} aria-label={`Remove ${doc.title} from workspace`} title="Remove from workspace" className="shrink-0 p-2 text-[#6e6a60] hover:bg-white hover:text-[#783d37]"><X size={12}/></button></div>)}
          </div>
          {documents.length > 4 && <button onClick={() => setShowAll(!showAll)} className="mt-2 flex items-center gap-1 px-2 text-[11px] font-semibold text-[#783d37]">{showAll ? "Show less" : "View all files"} <ChevronDown size={12}/></button>}
          <label className="mt-5 flex cursor-pointer items-center justify-center gap-2 border border-dashed border-[#b9b6aa] px-3 py-3 text-xs font-semibold text-[#55574f] transition hover:border-[#783d37] hover:bg-[#f2f0e9] focus-within:outline focus-within:outline-2 focus-within:outline-[#8b5e34] focus-within:outline-offset-2"><UploadCloud size={15}/> Add evidence files<input className="sr-only" type="file" multiple disabled={uploading || !workspaceReady} accept=".pdf,.txt,.md,.csv" onChange={(event) => { void handleFiles(event.target.files); event.currentTarget.value = ""; }}/></label>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">PDF up to 12 MB; text, Markdown and CSV up to 2 MB each. Maximum 60 files and 1.5 million extracted characters per workspace.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={exportWorkspaceBackup} disabled={!workspaceReady || !documents.length} className="flex items-center justify-center gap-2 border border-[#d9d7ce] bg-[#f2f0e9] px-2 py-2.5 text-[10px] font-semibold hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"><Download size={13}/> Export backup</button>
            <button type="button" onClick={() => backupInputRef.current?.click()} disabled={!workspaceReady} className="flex items-center justify-center gap-2 border border-[#d9d7ce] bg-[#f2f0e9] px-2 py-2.5 text-[10px] font-semibold hover:bg-white"><FileUp size={13}/> Import backup</button>
            <input ref={backupInputRef} type="file" accept=".json,application/json" disabled={!workspaceReady} className="hidden" onChange={(event) => { void importWorkspaceBackup(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }}/>
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">Backups include full document text. Store them privately. Import replaces the current workspace.</p>
          <button type="button" onClick={resetToDemoWorkspace} disabled={!workspaceReady} className="mt-2 w-full border border-[#d9d7ce] px-2 py-2 text-[10px] font-semibold text-[#783d37] hover:bg-white disabled:cursor-not-allowed disabled:opacity-50">Reset to fictional demo workspace</button>
          <div className="mt-3 border border-[#d9d7ce] bg-[#f2f0e9] p-3" role="status" aria-live="polite">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#58664f]">{storageStatus === "saved" ? "Saved on this device" : storageStatus === "error" ? "Local storage needs attention" : "Local workspace storage"}</div>
            <p className="mt-1 text-[10px] leading-relaxed text-[#62645d]">{storageMessage || (storageStatus === "saved" ? "Your evidence is stored in this browser only. It is not uploaded for storage or synced to an account." : storageStatus === "error" ? "Your current session remains available, but changes may not survive a refresh." : "Restoring or saving this workspace in your browser…")}</p>
            {storageStatus === "error" && <button type="button" onClick={() => void discardSavedWorkspace()} className="mt-2 border border-[#b47b36] px-2 py-1.5 text-[10px] font-semibold text-[#8b642f] hover:bg-white">Discard saved workspace and start fresh</button>}
          </div>
          <label className="mt-3 flex items-start gap-2 border border-[#d9d7ce] bg-[#f2f0e9] p-3 text-[10px] leading-relaxed text-[#55574f]"><input type="checkbox" className="mt-0.5 accent-[#783d37]" checked={allowExternalSynthesis} onChange={(event) => setAllowExternalSynthesis(event.target.checked)}/><span><strong>Allow external AI synthesis (optional).</strong> When enabled, retrieved excerpts, source labels and locations, and your question are sent to Google Gemini for drafting. Leave this off to use evidence-only processing without Gemini. Do not submit confidential or sensitive records unless you are authorised to share them with that provider.</span></label>
          <p className="mt-2 text-[10px] leading-relaxed text-[#68665e]">Submitting a question sends your session evidence to the application server for retrieval. Gemini receives retrieved excerpts and their source references only when you enable external synthesis.</p>
          {uploading && <p role="status" aria-live="polite" className="mt-2 text-[10px] font-semibold text-[#783d37]">Reading selected evidence…</p>}{ocrStatus && <p role="status" aria-live="polite" className="mt-2 text-[10px] leading-5 text-[#783d37]">{ocrStatus}</p>}
          {uploadMessage && <p role="status" aria-live="polite" className="mt-2 break-words text-[10px] leading-5 text-[#8b642f]">{uploadMessage}</p>}
          <div className="mt-8 border-t border-[#d2d0c7] pt-5">
            <div className="eyebrow text-[#68665e]">Case overview</div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="bg-[#f2f0e9] p-3"><div className="text-xl font-semibold tabular-nums">{documents.length}</div><div className="mt-1 text-[10px] text-[#62645d]">Sources</div></div>
              <div className="bg-[#f2f0e9] p-3"><div className="text-xl font-semibold tabular-nums">{uploadCount}</div><div className="mt-1 text-[10px] text-[#62645d]">Your files</div></div>
            </div>
          </div>
          <div className="mt-8 flex items-start gap-2 border-l-2 border-[#b47b36] pl-3 text-[10px] leading-relaxed text-[#62645d]"><CircleHelp size={13} className="mt-0.5 shrink-0"/> Demo records are fictional. Search results are retrieval matches, not findings of fact.</div>
        </aside>

        <section className="min-w-0 w-full px-4 py-7 sm:px-6 sm:py-8 lg:px-7 lg:py-9 2xl:px-10 2xl:py-10">
          <div data-section="overview" className="paper-grid relative overflow-hidden border-b border-[#d9d7ce] pb-8">
            <div className="relative z-10 max-w-3xl">
              <div className="eyebrow flex items-center gap-2 text-[#783d37]"><span className="h-px w-7 bg-[#783d37]"/> Investigation workspace / 01</div>
              <h1 className="serif mt-5 text-5xl leading-[.98] tracking-[-.045em] md:text-7xl">The truth is<br/><span className="italic text-[#783d37]">in the evidence.</span></h1>
              <p className="mt-5 max-w-xl text-sm leading-6 text-[#62645d]">Ask questions across fragmented case files. Follow every answer to its source. Know when the record doesn't give you enough.</p>
            </div>
            <div className="absolute right-2 top-4 hidden h-36 w-36 items-center justify-center rounded-full border border-[#d9d7ce] md:flex"><div className="absolute h-28 w-28 rounded-full border border-dashed border-[#c5c1b5]"/><Fingerprint size={48} strokeWidth={0.8} className="text-[#b8b3a6]"/><span className="absolute bottom-0 bg-[#f2f0e9] px-2 eyebrow text-[#68665e]">FQ / 001</span></div>
          </div>

          <section data-section="timeline" className="mt-7 border-t border-[#d9d7ce] pt-7">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="eyebrow text-[#783d37]">{isDemoWorkspace ? "Northbridge / 14 October 2026" : "User-supplied evidence / recorded dates"}</div>
                <h2 className="serif mt-2 text-3xl tracking-tight">Evidence timeline</h2>
                <p className="mt-2 max-w-xl text-xs leading-5 text-[#62645d]">A source-led sequence of recorded entries. Scroll horizontally to explore; close timestamps remain distinct where the records disagree.</p>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#68665e]">Scroll to explore&nbsp; →</div>
            </div>
            <div className="mt-6 w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain pb-4">
              <div className="relative flex min-w-max gap-3">
                <div className="absolute left-5 right-5 top-4 h-px bg-[#c9c6ba]"/>
                {(showAllTimeline ? chronology.events : chronology.events.slice(0, 100)).map((event) => (
                  <button key={event.id} onClick={() => { setSelectedChronologyEvent(event.id); setSelectedGraphDoc(event.sourceId); }} aria-pressed={selectedChronologyEvent === event.id} className={`relative w-[270px] shrink-0 snap-start border p-4 pt-9 text-left transition ${selectedChronologyEvent === event.id ? "border-[#783d37] bg-[#f8f7f2] shadow-[0_5px_18px_rgba(32,34,31,.08)]" : "border-[#d9d7ce] bg-[#f8f7f2] hover:border-[#a49c8c]"}`}>
                    <span className={`absolute left-4 top-[11px] z-10 h-2.5 w-2.5 rounded-full ring-4 ring-[#f2f0e9] ${event.uncertain ? "bg-[#b47b36]" : "bg-[#783d37]"}`}/>
                    <div className="flex items-center justify-between gap-2"><span className="text-sm font-bold tabular-nums">{event.timeLabel}</span>{event.uncertain && <span className="text-[10px] font-bold uppercase tracking-wider text-[#946b32]">Uncertain time</span>}</div>
                    <h3 className="serif mt-3 text-xl leading-snug">{event.title}</h3>
                    <p className="mt-2 min-h-[60px] text-xs leading-5 text-[#62645d]">{event.excerpt}</p>
                    <div className="mt-4 flex items-center justify-between border-t border-[#e3e1d8] pt-3"><span className="text-[10px] text-[#68665e]">{event.eventDate} · {event.location}</span><span className="eyebrow text-[#783d37]">{event.sourceId}</span></div>
                  </button>
                ))}
                {chronology.events.length === 0 && <div className="w-full border border-dashed border-[#c9c6ba] p-6 text-xs text-[#62645d]">No explicit clock times were detected in the indexed documents. The source text remains available below.</div>}
                {chronology.events.length > 100 && <button type="button" onClick={() => setShowAllTimeline((value) => !value)} className="shrink-0 self-start border border-[#d9d7ce] bg-[#f8f7f2] px-4 py-3 text-xs font-semibold text-[#783d37]">{showAllTimeline ? "Show first 100 entries" : `Show all ${chronology.events.length} entries`}</button>}
              </div>
            </div>
            {selectedTimelineEvent && <div className="mt-2 border border-[#d9d7ce] bg-[#f8f7f2] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><div className="eyebrow text-[#783d37]">Selected chronology entry / {selectedTimelineEvent.sourceId}</div><span className="text-[10px] text-[#68665e]">{selectedTimelineEvent.sourceTitle} · {selectedTimelineEvent.location}</span></div>
              <p className="mt-2 text-xs leading-5 text-[#55574f]">“{selectedTimelineEvent.excerpt}”</p>
              <p className="mt-2 text-[10px] text-[#68665e]">Event date noted in passage: {selectedTimelineEvent.eventDate}. Source file date: {selectedTimelineEvent.sourceDate}. This entry is shown as written in its source, not as an independently verified event.</p>
            </div>}
            {chronology.approximate.length > 0 && <div className="mt-3 border border-[#d9d7ce] bg-[#eeece4] p-4">
              <div className="eyebrow text-[#8b642f]">Approximate / no clock time stated</div>
              <p className="mt-1 text-[10px] leading-5 text-[#62645d]">These passages contain relative time language but no precise clock time. They are kept separate rather than assigned an invented position.</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">{chronology.approximate.map((mention) => <button key={mention.id} onClick={() => setSelectedGraphDoc(mention.sourceId)} className="border-l-2 border-[#b47b36] bg-[#f8f7f2] p-3 text-left hover:bg-white"><div className="text-[10px] font-bold text-[#783d37]">{mention.sourceId} · {mention.location}</div><p className="mt-1 text-xs leading-5 text-[#55574f]">{mention.excerpt}</p><div className="mt-1 text-[10px] text-[#68665e]">{mention.sourceTitle}</div></button>)}</div>
            </div>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] leading-5 text-[#68665e]"><span>{chronology.events.length} timed entries · {chronology.approximate.length} approximate mentions · {documents.length} indexed sources</span><span>Chronology follows source dates and recorded times, not inferred event causation.</span></div>
          </section>

          {(reviewSignals.length > 0 || evidenceReview.analysisTruncated) && <section data-section="review" className="mt-5 border border-[#d9c9aa] bg-[#f6f0e5] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[#8b642f]"><AlertTriangle size={16}/><span className="eyebrow">Evidence review / needs attention</span></div>
              <span className="text-[10px] uppercase tracking-[.12em] text-[#8b642f]">{reviewSignals.length} review signal{reviewSignals.length === 1 ? "" : "s"}</span>
            </div>
            <h2 className="serif mt-2 text-2xl">Details that may not line up.</h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-[#777064]">These are automated review prompts, not confirmed contradictions. Current rules focus on alerts, alarms, inspections, sensors and maintenance terms; unrelated records can still require human filtering. Compare the original records before drawing conclusions.</p>
            {(evidenceReview.omittedCount > 0 || evidenceReview.analysisTruncated) && <p role="status" className="mt-3 border-l-2 border-[#b47b36] bg-[#faf7f0] px-3 py-2 text-xs leading-5 text-[#8b642f]">{evidenceReview.omittedCount > 0 ? `Showing the first 12 review signals. ${evidenceReview.omittedCount} additional signal(s) were detected but omitted from this view. ` : ""}{evidenceReview.analysisTruncated ? "Candidate analysis reached its safety limit; some possible pairs were not evaluated. Narrow the workspace to inspect further." : "Narrow the workspace or review the source files to inspect further."}</p>}
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {reviewSignals.map((signal) => <article key={signal.id} className="border border-[#dfd2bb] bg-[#faf7f0] p-4">
                <div className="flex items-center justify-between gap-2"><span className="eyebrow text-[#8b642f]">{signal.kind === "time-variance" ? "Time variance" : "Status conflict"}</span><span className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">Review</span></div>
                <h3 className="serif mt-2 text-xl">{signal.title}</h3>
                <p className="mt-2 text-xs leading-5 text-[#6f6a60]">{signal.explanation}</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {signal.sources.map((source) => <div key={source.id + source.excerpt} className="border-l-2 border-[#b47b36] pl-3">
                    <div className="text-[10px] font-bold text-[#783d37]">{source.id} · {source.location}</div>
                    <p className="mt-1 text-[11px] leading-5 text-[#55574f]">{source.excerpt}</p>
                    <div className="mt-1 text-[10px] text-[#68665e]">{source.title}</div>
                  </div>)}
                </div>
              </article>)}
            </div>
          </section>}
          <section data-section="review" className="mt-8 border border-[#d9d7ce] bg-[#eeece4] p-5 md:p-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="eyebrow text-[#783d37]">Source connections / relationship map</div>
                <h2 className="serif mt-2 text-3xl tracking-tight">Evidence relationship explorer</h2>
                <p className="mt-2 max-w-2xl text-xs leading-5 text-[#62645d]">Explore which records are connected by an automated review signal. A connection means the records share a review topic, not that one caused or confirms the other.</p>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[#68665e]"><span className="h-2 w-2 rounded-full bg-[#b47b36]"/> Potential discrepancy</div>
            </div>
            <div className="mt-5 max-w-full overflow-x-auto overscroll-x-contain">
              <div className="relative" style={{ minWidth: `${Math.max(680, documents.length * 140 + Math.max(0, documents.length - 1) * 12)}px` }}>
                <svg viewBox="0 0 1000 250" className="pointer-events-none absolute inset-0 h-[250px] w-full" role="img" aria-label="Potential review relationships between evidence documents">
                  {reviewSignals.map((signal, signalIndex) => {
                    const ids = signal.sources.map((source) => source.id);
                    const positions: Record<string, number> = {};
                    const count = Math.max(1, documents.length);
                    const gridWidth = Math.max(680, count * 140 + Math.max(0, count - 1) * 12);
                    const gapUnits = 12 * 1000 / gridWidth;
                    const columnWidth = (1000 - Math.max(0, count - 1) * gapUnits) / count;
                    documents.forEach((doc, index) => { positions[doc.id] = (index + 0.5) * columnWidth + index * gapUnits; });
                    const x1 = positions[ids[0]];
                    const x2 = positions[ids[1]];
                    if (x1 === undefined || x2 === undefined) return null;
                    const mid = (x1 + x2) / 2;
                    const curveY = 24 + (signalIndex % 3) * 24;
                    const label = signal.title.length > 25 ? signal.title.slice(0, 22) + "…" : signal.title;
                    return <g key={signal.id}>
                      <path d={`M ${x1} 116 Q ${mid} ${curveY} ${x2} 116`} fill="none" stroke="#b47b36" strokeWidth="2" strokeDasharray="5 6" opacity=".85"/>
                      <circle cx={x1} cy="116" r="4" fill="#b47b36"/><circle cx={x2} cy="116" r="4" fill="#b47b36"/>
                      <rect x={mid-76} y={Math.max(2,curveY-14)} width="152" height="20" rx="10" fill="#eee9dc" stroke="#d8c9aa"/>
                      <text x={mid} y={Math.max(15,curveY)} textAnchor="middle" fontSize="10" fill="#87652f">{label}</text>
                    </g>;
                  })}
                </svg>
                <div className="relative grid min-h-[250px] items-start gap-3" style={{gridTemplateColumns:`repeat(${Math.max(1,documents.length)}, minmax(140px,1fr))`}}>
                  {documents.map((doc,index) => {
                    const connections = reviewSignals.filter((signal) => signal.sources.some((source) => source.id === doc.id));
                    return <button key={doc.id} onClick={() => setSelectedGraphDoc(doc.id)} aria-pressed={selectedGraphDoc === doc.id} className={`relative z-10 mt-[104px] min-w-0 border p-3 text-left transition ${selectedGraphDoc === doc.id ? "border-[#783d37] bg-[#faf8f2] shadow-[0_5px_18px_rgba(32,34,31,.08)]" : "border-[#d2d0c7] bg-[#f5f3ec] hover:border-[#a49c8c]"}`}>
                      <div className="flex items-center justify-between gap-1"><span className="eyebrow text-[#783d37]">{doc.id}</span><span className={`h-2 w-2 rounded-full ${connections.length ? "bg-[#b47b36]" : "bg-[#9b9b8e]"}`}/></div>
                      <div className="mt-2 line-clamp-2 text-xs font-bold leading-5">{doc.title}</div>
                      <div className="mt-2 flex items-center justify-between gap-2"><span className="truncate text-[10px] text-[#68665e]">{doc.kind}</span><span className="shrink-0 text-[10px] font-bold text-[#8b642f]">{connections.length} link{connections.length===1?"":"s"}</span></div>
                    </button>;
                  })}
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#d7d4c9] pt-3">
              <p className="text-[10px] leading-5 text-[#68665e]">{reviewSignals.length} review-linked relationship{reviewSignals.length === 1 ? "" : "s"} · {documents.length} indexed sources</p>
              <p className="text-[10px] text-[#68665e]">Select a source to inspect its context</p>
            </div>
            {(() => {
              const selected = documents.find((doc) => doc.id === selectedGraphDoc) ?? documents[0];
              if (!selected) return null;
              const related = reviewSignals.filter((signal) => signal.sources.some((source) => source.id === selected.id));
              return <div className="mt-4 grid gap-4 border-t border-[#d7d4c9] pt-4 md:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)]">
                <div>
                  <div className="eyebrow text-[#783d37]">Selected source / {selected.id}</div>
                  <h3 className="serif mt-2 text-xl">{selected.title}</h3>
                  <p className="mt-1 text-[11px] text-[#68665e]">{selected.kind} · {selected.date}</p>
                  <div className="mt-3 space-y-2">
                    {related.length ? related.map((signal) => <div key={signal.id} className="border-l-2 border-[#b47b36] bg-[#f6f0e5] p-3"><div className="text-[10px] font-bold text-[#8b642f]">{signal.title}</div><p className="mt-1 text-[11px] leading-5 text-[#6f6a60]">{signal.explanation}</p><div className="mt-2 text-[10px] text-[#8b642f]">Also linked: {signal.sources.filter((source) => source.id !== selected.id).map((source) => source.id).join(", ")}</div></div>) : <p className="text-xs leading-5 text-[#62645d]">No automated review link is currently associated with this source. This does not mean the document is unrelated to the case.</p>}
                  </div>
                </div>
                <div className="bg-[#f8f7f2] p-4">
                  <div className="eyebrow text-[#68665e]">Original extracted context</div>
                  {(selected.pageTexts?.length ? selected.pageTexts : [selected.text]).map((page,index) => <details key={index} open={index===0} className="mt-2 border-b border-[#e3e0d6] pb-2 last:border-0"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[#77766d]"><span>{selected.pageTexts?.length ? `Page ${index+1}` : "Full text"}</span><span className="text-[#6e6a60]">View context +</span></summary><p className="whitespace-pre-wrap border-l border-[#c7c2b5] pl-3 text-xs leading-5 text-[#55574f]">{page}</p></details>)}
                </div>
              </div>;
            })()}
          </section>
          <div data-section="analysis" className="mt-8 grid min-w-0 gap-6 2xl:gap-8 xl:grid-cols-[minmax(0,1.15fr)_minmax(280px,.85fr)] 2xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)]">
            <div>
              <div className="flex items-center justify-between"><div className="eyebrow text-[#68665e]">Interrogate the record</div><div className="text-[10px] text-[#68665e]">NATURAL LANGUAGE SEARCH</div></div>
              <div className="mt-3 border border-[#c9c6ba] bg-[#f8f7f2] p-2 shadow-[0_8px_30px_rgba(32,34,31,.04)] focus-within:border-[#783d37]">
                <div className="flex items-start gap-3 px-2 pt-2"><Search className="mt-1 text-[#783d37]" size={18}/><input ref={inputRef} aria-label="Ask a question across all evidence files" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) ask(); }} placeholder="Ask a question across all case files..." className="min-h-12 w-full bg-transparent text-sm outline-none placeholder:text-[#77756d]"/></div>
                <div className="mt-3 flex items-center justify-between border-t border-[#e3e1d8] px-2 pt-2"><span className="text-[10px] text-[#68665e]">Searching {documents.length} indexed sources</span><button disabled={loading} onClick={() => void ask()} className="flex items-center gap-2 bg-[#783d37] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#5f302c] disabled:cursor-wait disabled:opacity-60">{loading ? "Searching..." : "Search evidence"} <ArrowUpRight size={14}/></button></div>
              </div>
              <div className="mt-4"><div className="eyebrow text-[#68665e]">Suggested questions</div><div className="mt-2 flex gap-2 overflow-x-auto pb-2">{suggested.map((item) => <button key={item} onClick={() => { setQuestion(item); ask(item); }} className="shrink-0 whitespace-nowrap border border-[#d9d7ce] px-3 py-2 text-left text-[11px] text-[#65665e] transition hover:border-[#783d37] hover:text-[#783d37]">{item}</button>)}</div></div>

              <div className="mt-9" aria-live="polite" aria-atomic="true">
                <div className="flex items-center justify-between border-b border-[#d9d7ce] pb-3"><div className="eyebrow text-[#68665e]">Query response</div><div className="flex items-center gap-1.5 text-[10px] text-[#68665e]"><Sparkles size={12}/> Retrieval engine</div></div>
                {loading ? <div className="my-5 border border-[#d9d7ce] bg-[#f8f7f2] p-5"><div className="text-xs font-bold text-[#783d37]">Searching across {documents.length} evidence sources...</div><p className="mt-2 text-xs text-[#62645d]">Retrieving passages and checking whether the record supports an answer.</p></div> : result.status === "supported" ? <div className="py-5">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#58664f]"><ShieldCheck size={15}/> Relevant evidence located</div>
                  <p className="serif mt-3 text-2xl leading-snug">{claims.length ? "Source-linked statements for human review." : answer || `The records contain ${result.hits.length} relevant passages for this question.`}</p><div className="mt-2 text-[10px] uppercase tracking-[.14em] text-[#68665e]">Answer mode · {provider === "gemini-review-required" ? "Gemini synthesis · human review required" : provider === "extractive-fallback" ? "Evidence-only fallback" : "Evidence-only answer"}</div>{claims.length > 0 && <div className="mt-4 space-y-3">{claims.map((claim, index) => <div key={index} className="border-l-2 border-[#b47b36] pl-3"><p className="text-xs leading-5 text-[#41433d]">{claim.text}</p><div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-[10px] font-bold uppercase tracking-[.12em] text-[#68665e]">Trace to source</span>{claim.evidence.map((evidence, evidenceIndex) => { const hitIndex = result.hits.findIndex((hit) => hit.document.id === evidence.sourceId && hit.location === evidence.location && hit.excerpt === evidence.excerpt); return <button key={evidence.sourceId + evidence.location + evidenceIndex} disabled={hitIndex < 0} onClick={() => { if (hitIndex >= 0) { setActiveHit(hitIndex); sourceContextRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); } }} className="inline-flex items-center gap-1 border border-[#d9d7ce] bg-[#f8f7f2] px-2 py-1 text-[10px] font-bold text-[#783d37] transition hover:border-[#783d37] disabled:opacity-40">{evidence.sourceId} · {evidence.location} <ArrowUpRight size={10}/></button>; })}</div></div>)}</div>}
                  <p className="mt-3 max-w-2xl text-xs leading-5 text-[#62645d]">The excerpts below are the source material retrieved by the search. Review the original context before drawing conclusions. A retrieval match is not proof that a claim is true.</p>
                  <div className="mt-6 space-y-3">{result.hits.map((hit, index) => <button key={hit.document.id + index} onClick={() => setActiveHit(index)} className={`block w-full border p-4 text-left transition ${activeHit === index ? "border-[#783d37] bg-[#f8f7f2]" : "border-[#d9d7ce] bg-transparent hover:bg-[#eeece4]"}`}>
                    <div className="flex items-center justify-between gap-3"><span className="eyebrow text-[#783d37]">Source {String(index + 1).padStart(2,"0")} / {hit.document.id}</span><span className="text-[10px] text-[#68665e]">{hit.document.title} · {hit.location}{hit.document.ocrPages?.includes(Number(hit.location.match(/\d+/)?.[0] ?? 0)) ? " · OCR-derived" : ""}</span></div>
                    <p className="mt-3 text-sm leading-6 text-[#41433d]">“{hit.excerpt}”</p>
                    <div className="mt-3 flex items-center justify-between"><span className="text-[10px] text-[#68665e]">Lexical relevance · {(hit.score * 100).toFixed(0)}%</span><span className="flex items-center gap-1 text-[10px] font-bold text-[#783d37]">Inspect source <ArrowUpRight size={12}/></span></div>
                  </button>)}</div>
                  {selectedHit && <div ref={sourceContextRef} tabIndex={-1} className="mt-4 scroll-mt-6 border border-[#d9d7ce] bg-[#f8f7f2] p-4 outline-none focus-visible:ring-2 focus-visible:ring-[#783d37]"><div className="eyebrow text-[#783d37]">Original source context</div><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><div className="text-xs font-bold">{selectedHit.document.title}</div><div className="text-[10px] text-[#68665e]">{selectedHit.location} · {selectedHit.document.kind}</div></div><p className="mt-3 whitespace-pre-wrap text-xs leading-6 text-[#55574f]">{selectedSourceText}</p><div className="mt-3 border-t border-[#e3e1d8] pt-2 text-[10px] text-[#68665e]">Original extracted text · Spacing may be normalized in retrieved excerpts. Compare this context with the cited passage above.</div></div>}
                  {result.hits.length >= 2 && <section className="mt-8 border border-[#c9c6ba] bg-[#eeece4] p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><div className="eyebrow text-[#783d37]">Side-by-side source review</div><h3 className="serif mt-2 text-2xl">Compare retrieved passages.</h3><p className="mt-1 max-w-xl text-xs leading-5 text-[#62645d]">Place two retrieved records beside each other. Compare wording and context yourself; similarity or difference is not a finding of fact.</p></div>
                      <span className="border border-[#d5c9b4] bg-[#f8f7f2] px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">Manual review</span>
                    </div>
                    <div className="mt-4 grid gap-3 lg:grid-cols-2">
                      {[{label:"Record A",value:compareLeft,onChange:setCompareLeft},{label:"Record B",value:compareRight,onChange:setCompareRight}].map((choice) => {
                        const hit = result.hits[choice.value] ?? result.hits[0];
                        return <article key={choice.label} className="min-w-0 border border-[#d9d7ce] bg-[#f8f7f2] p-4">
                          <label className="eyebrow text-[#68665e]" htmlFor={choice.label === "Record A" ? "compare-record-a" : "compare-record-b"}>{choice.label} / Select source</label>
                          <select id={choice.label === "Record A" ? "compare-record-a" : "compare-record-b"} value={choice.value} onChange={(event) => choice.onChange(Number(event.target.value))} className="mt-2 w-full min-w-0 border border-[#d9d7ce] bg-white px-3 py-2 text-xs outline-none focus:border-[#783d37]">
                            {result.hits.map((option,index) => <option key={option.document.id + index} value={index}>{option.document.id} · {option.document.title} · {option.location}</option>)}
                          </select>
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#e3e1d8] pb-3"><span className="text-xs font-bold text-[#783d37]">{hit.document.id}</span><span className="text-[10px] text-[#68665e]">{hit.location} · {hit.document.kind}</span></div>
                          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#41433d]">“{hit.excerpt}”</p>
                          <div className="mt-4 border-t border-[#e3e1d8] pt-3"><div className="eyebrow text-[#68665e]">Source record</div><div className="mt-1 text-xs font-semibold">{hit.document.title}</div><div className="mt-1 text-[10px] text-[#68665e]">{hit.document.date} · Retrieved passage · {(hit.score * 100).toFixed(0)}% lexical relevance</div><button onClick={() => { setActiveHit(choice.value); sourceContextRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); sourceContextRef.current?.focus({ preventScroll: true }); }} className="mt-3 text-[10px] font-bold text-[#783d37] underline underline-offset-4 hover:text-[#5f302c]">Open in source context ↓</button></div>
                        </article>;
                      })}
                    </div>
                    {compareLeft === compareRight && <p className="mt-3 text-[10px] text-[#8b642f]">Both columns currently show the same retrieved passage. Choose a different source in one column to compare records.</p>}
                    <p className="mt-3 border-t border-[#d7d4c9] pt-3 text-[10px] leading-5 text-[#68665e]">ForensicQuery displays retrieved text and source metadata only. It does not automatically decide whether records agree, conflict, or describe the same event.</p>
                  </section>}
                </div> : <div className="my-5 border border-[#d8c6a9] bg-[#f6f0e5] p-5"><div className="flex items-center gap-2 text-xs font-bold text-[#8b642f]"><CircleHelp size={16}/> Insufficient evidence</div><p className="serif mt-3 text-2xl">The record doesn't support a reliable answer yet.</p><p className="mt-2 text-xs leading-5 text-[#62645d]">{answer || "No passage met the current retrieval threshold. Try a different wording or add more source documents. ForensicQuery will not fill gaps with guesses."}</p></div>}
              </div>
            </div>

            <aside className="space-y-7">
              <div className="border border-[#c9c6ba] bg-[#f8f7f2] p-5">
                <div className="flex items-center justify-between gap-3"><div className="eyebrow text-[#783d37]">Evidence quality / live audit</div><span className="text-[10px] font-bold uppercase tracking-wider text-[#68665e]">Live audit</span></div>
                <h2 className="serif mt-3 text-2xl">What the record covers.</h2>
                <p className="mt-1 text-[11px] leading-5 text-[#62645d]">A transparent view of retrieval coverage, not a verdict on accuracy or truth.</p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{matchedSourceCount}<span className="text-sm text-[#6e6a60]">/{documents.length}</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Sources with passages</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{Math.round(topLexicalMatch * 100)}<span className="text-sm text-[#6e6a60]">%</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Top lexical match</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{termsInRetrieved.length}<span className="text-sm text-[#6e6a60]">/{qualityTerms.length}</span></div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Query terms in hits</div></div>
                  <div className="border border-[#e1ded4] bg-[#f2f0e9] p-3"><div className="text-2xl font-semibold tabular-nums">{reviewSignals.length}</div><div className="mt-1 text-[10px] uppercase tracking-wider text-[#62645d]">Workspace flags</div></div>
                </div>
                <div className="mt-4 space-y-3 border-t border-[#e3e1d8] pt-3">
                  <div><div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold uppercase tracking-wider text-[#58664f]">Located in retrieved passages</span><span className="text-[10px] tabular-nums text-[#62645d]">{termsInRetrieved.length}</span></div><div className="mt-2 flex flex-wrap gap-1.5">{termsInRetrieved.length ? termsInRetrieved.map((term) => <span key={term} className="border border-[#d5ddcf] bg-[#eef1e9] px-2 py-1 text-[10px] text-[#58664f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">No key query terms matched yet.</span>}</div></div>
                  <div><div className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">In files, outside retrieved passages</div><div className="mt-2 flex flex-wrap gap-1.5">{termsOutsideHits.length ? termsOutsideHits.map((term) => <span key={term} className="border border-[#e2d5bf] bg-[#f6f0e5] px-2 py-1 text-[10px] text-[#8b642f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">None detected.</span>}</div></div>
                  <div><div className="text-[10px] font-bold uppercase tracking-wider text-[#8b642f]">No lexical match in indexed text</div><div className="mt-2 flex flex-wrap gap-1.5">{termsNotFound.length ? termsNotFound.map((term) => <span key={term} className="border border-[#e2d5bf] bg-[#f6f0e5] px-2 py-1 text-[10px] text-[#8b642f]">{term}</span>) : <span className="text-[10px] text-[#68665e]">All extracted query terms appear somewhere in the indexed text.</span>}</div></div>
                </div>
                <div className="mt-4 border-t border-[#e3e1d8] pt-3 text-[10px] leading-5 text-[#68665e]">Term coverage uses conservative word-form normalization (for example, “documented” can match “document”). “No lexical match” means no matching word form was found, not that the underlying concept or event is absent. Review flags are heuristic prompts, not confirmed contradictions. Lexical relevance is not calibrated confidence, corroboration, or proof.</div>
              </div>
              <div id="evidence-protocol-details" className="border border-[#d9d7ce] bg-[#eae8e0] p-5">
                <div className="flex items-center justify-between"><div className="eyebrow text-[#68665e]">Evidence protocol</div><ShieldCheck size={16} className="text-[#58664f]"/></div>
                <h2 className="serif mt-3 text-2xl">Trace every claim.</h2>
                <div className="mt-4 space-y-3">
                  {[["01","Source-linked","Every result points to a named evidence file."],["02","Context preserved","Extracted passages remain traceable and inspectable."],["03","Uncertainty visible","Missing support is reported, not invented."]].map(([n,title,desc]) => <div key={n} className="flex gap-3 border-t border-[#d2d0c7] pt-3"><span className="eyebrow text-[#6e6a60]">{n}</span><div><div className="text-xs font-bold">{title}</div><div className="mt-1 text-[11px] leading-5 text-[#62645d]">{desc}</div></div></div>)}
                </div>
              </div>
<div className="flex items-start gap-3 bg-[#20221f] p-5 text-[#f2f0e9]"><BookOpen size={17} className="mt-0.5 shrink-0 text-[#d4b88d]"/><div><div className="eyebrow text-[#d4b88d]">Investigator's note</div><p className="serif mt-2 text-lg leading-snug">A source can tell you what was recorded. It cannot, by itself, tell you what happened.</p></div></div>
            </aside>
          </div>
          <footer className="mt-12 flex flex-col justify-between gap-2 border-t border-[#d9d7ce] py-5 text-[10px] text-[#68665e] md:flex-row"><span>FORENSICQUERY / EVIDENCE, NOT ASSUMPTIONS</span><span>{isDemoWorkspace ? "DEMONSTRATION ENVIRONMENT · FICTIONAL CASE DATA" : "LOCAL WORKSPACE · USER-SUPPLIED SOURCE MATERIAL"}</span></footer>
        </section>
      </div>
    </main>
  );
}