# ForensicQuery

**Evidence, not assumptions.**

ForensicQuery is an evidence intelligence workspace for searching fictional case files, asking questions across multiple sources, and inspecting the exact passages behind every answer.

## Core workflow

1. Add fictional reports, statements, messages, and logs.
2. Extract PDF text while retaining page locations, or index text, Markdown, and CSV files.
3. Ask a question across the evidence collection.
4. Retrieve and rank source passages.
5. Inspect the verbatim excerpts, source IDs, and page locations behind the response.
6. Abstain when the evidence does not meet the retrieval threshold.

## Trust and evidence rules

- Factual claims must be tied to retrieved source passages.
- Source excerpts remain verbatim and are displayed with their document and location.
- An absence of documentation is not proof that an event did not happen.
- Conflicting accounts must remain distinguishable.
- The system must not infer identity, guilt, motive, or causation from association.
- Evidence workspaces are automatically saved in the browser's IndexedDB on the current device and browser profile; they are sent to the answer endpoint only when a question is submitted.
- The default answer mode is extractive and requires no external AI API.
- Optional Gemini synthesis is server-side and requires both `GEMINI_API_KEY` and explicit user opt-in. When enabled, the question, retrieved excerpts, and their source labels and locations are sent to Google Gemini. Without opt-in, the system uses evidence-only processing. Model-generated claims are restricted to retrieved source references; if synthesis fails, the system falls back to extractive evidence.

## Current implementation

- Next.js 15, React 19, TypeScript, Tailwind CSS.
- PDF text extraction using the `pdf-parse` 2.x API, with page-by-page processing, page-aware locations, parser cleanup, per-page/aggregate text limits, and explicit warnings for pages without selectable text in mixed PDFs.
- TXT, Markdown, and CSV ingestion.
- Automatic local-only workspace persistence with bounded schema validation, versioned JSON backup export/import, per-source removal, and a confirmed reset to the fictional demo; no account sync or server-side evidence database.
- Passage-level retrieval with term normalization and inverse-document-frequency weighting.
- Deterministic evidence sufficiency threshold and abstention.
- Optional Gemini grounded synthesis with citation-reference validation and explicit user opt-in.
- Extractive fallback when external synthesis is not enabled, no API key is configured, or synthesis fails.
- Fictional Northbridge demonstration case.
- Vitest unit and API tests covering retrieval, a synthetic noisy-corpus ranking benchmark, chronology, evidence-review signals, request validation, PDF extraction, local workspace persistence, backup validation, and grounded synthesis.

## Local development

Requirements: Node.js 20 or newer and npm.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

Run retrieval tests:

```bash
npm test
```

Create a local `.env.local` only if you want to make optional Gemini synthesis available. It remains off until the user enables it in the workspace:

```env
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-2.5-flash
```

Never commit `.env.local` or expose the API key in client-side code. Without the key, ForensicQuery remains usable in extractive mode.

## Current limitations

- PDF extraction handles selectable text; fully scanned PDFs are rejected with a clear message, and pages without selectable text inside mixed PDFs are retained and flagged as pages without selectable text. OCR itself is not yet implemented.
- Evidence is persisted in browser-local IndexedDB on the current device and browser profile. It is not uploaded for storage, synced to an account, or encrypted by the application. Clearing site data or losing the browser profile can delete it; users can export and import versioned JSON backups. Backup files contain full document text and must be stored privately.
- Authentication and deployment-grade per-user rate limiting are not implemented. Add platform-level access controls and a shared-store or edge rate limiter before exposing a Gemini-enabled instance to untrusted public traffic. The Gemini opt-in is a user-interface consent signal, not an access-control mechanism; direct API callers can request synthesis.
- Retrieval is lexical with lightweight term normalization, not a trained forensic model.
- Gemini citations are checked against retrieved source references, but generated prose still requires human review for entailment and context.
- The current demonstration dataset is fictional and must not be represented as a real investigation.

## Product principles

**Evidence-first. Traceability. Abstention. Neutrality. Privacy-aware.**

ForensicQuery is a research aid, not an authority on guilt, identity, or legal conclusions.
