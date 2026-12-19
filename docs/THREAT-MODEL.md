# ForensicQuery Threat Model

**Status:** Baseline design review  
**Scope:** The current Next.js prototype and its fictional-document workflow  
**Last reviewed:** 2026-12-19

## Purpose and safety boundary

ForensicQuery helps users search a collection of documents and inspect the passages returned as evidence. It is a research prototype, not a forensic authority. It must not determine guilt, identity, motive, or causation. Demonstrations and tests should use fictional or otherwise non-sensitive material.

This document records trust boundaries and controls verified or still requiring deployment-specific verification. It is not a certification.

## Assets to protect

- Uploaded document contents and extracted text.
- The user's questions and the relationship between questions and source documents.
- Citation identifiers, excerpts, page locations, and retrieval results.
- The optional Gemini API key.
- The integrity and availability of the application and its evidence index.

## Trust boundaries and data flow

1. **Browser to upload endpoint:** A user-selected file is submitted for text extraction. Treat the file name, MIME type, metadata, and file contents as untrusted.
2. **Browser-local evidence to answer endpoint:** Evidence documents are automatically persisted in IndexedDB in the current browser profile and loaded into the workspace on startup. They are sent to the answer endpoint only when the user submits a question. Treat both the question and all document text as untrusted input.
3. **Server to optional Gemini API:** Retrieved evidence excerpts are sent to Google's Gemini API only when the user explicitly enables the external-synthesis option and `GEMINI_API_KEY` is configured. The default is evidence-only processing. The API key remains server-side and is sent in the `x-goog-api-key` request header rather than the URL. Do not enable this path for confidential or personally identifying material.
4. **Answer to user:** Retrieved excerpts and generated answer text are displayed as separate evidence and interpretation layers. A citation reference establishes where a passage came from; it does not by itself prove that every sentence in generated prose is entailed by that passage.

## Controls implemented in the API

- Application-wide response headers disable MIME sniffing, deny framing, limit referrer disclosure, and disable camera, microphone, and geolocation access. Verify the hosting platform or CDN preserves these headers.
- Production middleware requires a shared HTTP Basic username and password. Missing or weak credentials fail closed with HTTP 503; unauthenticated requests receive HTTP 401. The password must be at least 16 characters. This is a shared gate for a private demo, not per-user identity, roles, or document-level authorization. Static build assets remain public and contain no evidence data.
- The answer endpoint enforces a streamed 8 MiB request-body ceiling before JSON parsing. It validates document shape, unique IDs, page metadata, per-document text, aggregate text, and document count before retrieval.
- The browser workspace store validates document IDs, metadata, page counts, per-document text, aggregate text, and duplicate IDs before saving or restoring evidence in IndexedDB. Versioned JSON backup import applies the same validation and requires confirmation before replacing the active workspace. Persistence remains local to the browser profile; it is not encryption or access control. Exported backups contain full source text.
- The PDF endpoint enforces a streamed multipart-body ceiling before multipart parsing, then checks PDF size, MIME type, a `%PDF-` signature within the first 1,024 bytes, page count, and extracted-text limits.
- PDF extraction uses the `pdf-parse` 2.x parser API. It checks the page count before extraction, processes one page at a time, enforces a 250-page cap, a 1.5 million-character aggregate cap, and a 500,000-character per-page ceiling, reports page numbers with no selectable text, and destroys parser resources in a `finally` block. Scanned pages can be rendered with PDF.js and OCR-processed in the browser with Tesseract.js, limited to 25 pages per file. Page images and OCR text stay in the browser during OCR; the OCR worker/runtime and English language data are downloaded from public asset hosts. OCR output is untrusted and must be checked against the original page.
- Gemini model names are restricted to a conservative identifier character set before being placed in the request URL; the API key is transmitted separately in the `x-goog-api-key` header.
- External Gemini synthesis requires an explicit browser-side opt-in flag. Without that flag, the endpoint uses evidence-only extractive responses even when a server API key is configured. The flag expresses user intent in the UI; it is not authentication, and direct API callers can set it themselves.
- Gemini claims are accepted only when they reference evidence IDs supplied to that model call. Each accepted claim is returned with the exact source ID, location, and excerpt used for human inspection. This validates reference membership, not semantic entailment.

## Threats and remaining controls

| Threat | Why it matters | Current control / remaining verification |
| --- | --- | --- |
| Malformed or oversized uploads | Parsing consumes CPU and memory before useful text is available. | Streamed request cap precedes multipart parsing; file, page and text limits follow. Verify hosting-platform request limits too. |
| Prompt injection inside a document | A document may contain text that looks like instructions to the model. | System instructions explicitly classify source text as untrusted data. Keep testing with fictional injection strings. |
| Unsupported generated claims | A model may cite a real passage while adding details the passage does not support. | Claims retain exact supporting excerpts; reference membership is checked. Human entailment review remains necessary. |
| Misleading or incorrect page locations | Users may inspect the wrong source context. | Page metadata is validated and exact excerpt locations are carried with accepted claims. Verify multi-page behavior in the browser. |
| False contradiction or chronology signals | Keyword heuristics can overstate disagreement or event order. | Signals remain review prompts. Negation, uncertainty, and event identity still require regression coverage. |
| Unauthenticated public access | A publicly reachable prototype could expose the workspace interface and APIs. | Production middleware requires a configured shared HTTP Basic credential and fails closed if it is missing or weak. Use HTTPS and hosting-provider secret storage. The shared gate is not a multi-user identity or authorization system. |
| API key exposure | A leaked key can be used outside the application. | Key is read from server-side environment configuration and is not returned by the route. Verify deployment secrets and client bundles. |
| Sensitive-data disclosure | Evidence may contain private or confidential information. | External synthesis is off by default and requires an explicit opt-in. The UI explains that retrieved excerpts, source labels and locations, and the question are sent to Google Gemini. Local IndexedDB is not encrypted by the application and is accessible to someone with access to the same browser profile. Do not upload real investigative, confidential, or personally identifying records. |
| Denial of service | Large collections or repeated requests can exhaust resources or external API quota. | Request, document, page and text limits are implemented. Per-user rate limiting still requires a deployment-aware store or edge control. |
| Cross-site framing and browser leakage | The interface could be embedded or expose referrer information. | Next.js config sets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, a strict referrer policy, and a restrictive permissions policy. Verify these survive the deployed hosting/CDN path. |

## Product boundaries

- The default answer path is extractive and does not require an external AI API.
- Gemini synthesis is optional, disabled by default, and requires both explicit user opt-in and a server-side `GEMINI_API_KEY`.
- Gemini-generated prose is an interpretation, not a verified finding. Citation-reference validation is not semantic entailment verification.
- Evidence is persisted in browser-local IndexedDB for the current browser profile and device. It is not synced or encrypted by the application. Clearing browser site data or losing the profile can remove it; users can export and import versioned JSON backups. Backup files contain full document text and must be stored privately.
- PDF extraction handles selectable text and flags pages without selectable text. The browser can OCR up to 25 such pages per PDF using PDF.js and Tesseract.js. OCR output and per-page confidence are retained as derived text with explicit page provenance. OCR does not establish accuracy; a human must verify it against the original page. OCR assets are downloaded from public hosts, but page images and recognized text are not sent to those hosts.
- Retrieval is lexical and heuristic. A missing match is not proof that a fact is absent from the underlying world.
- The shared HTTP Basic gate is intended only for a controlled single-team demo. It does not provide per-user identity, roles, or document-level permissions. Configure a hosting-provider identity layer for multi-user use.
- This prototype does not implement persistent per-user rate limiting. Add an edge or shared-store limiter before exposing it to untrusted public traffic.

## Release verification checklist

- [ ] Streamed request-size limits are exercised with and without Content-Length.
- [ ] Invalid, malformed, and over-limit files return bounded errors without crashing the app.
- [ ] Multi-page PDFs retain correct page locations, flag pages without selectable text in mixed PDFs, and reject files over the page cap.
- [ ] Short log entries, abbreviations, and separate records remain independently retrievable.
- [ ] Embedded instructions in source documents do not override application instructions.
- [ ] Generated statements are traceable to exact supporting passages; semantic entailment is reviewed by a human.
- [ ] Negated, uncertain, and reset-time statements do not produce misleading contradiction or chronology signals.
- [ ] Gemini credentials are never present in client bundles, response bodies, or request URLs.
- [ ] The UI clearly distinguishes source text, model interpretation, and heuristic review signals.
- [ ] CI type-check, tests, and production build pass.

## Reporting and safe testing

Report suspected vulnerabilities privately using the repository's GitHub Security reporting feature. Reproduction steps should use fictional or non-sensitive test data. Do not publish private records, credentials, or real investigative material in issues or test fixtures.
