# ForensicQuery

**Evidence, not assumptions.**

ForensicQuery is an evidence intelligence workspace for searching fictional case files, asking questions across multiple sources, and inspecting the exact passages behind every answer.

The goal is not to produce confident-sounding summaries. The goal is to make evidence discoverable, traceable, and honest about uncertainty.

## Core workflow

1. Create a case workspace.
2. Upload fictional reports, statements, messages, and logs.
3. Extract and index text while preserving source names and page/section locations.
4. Ask a natural-language question across the evidence collection.
5. Inspect an answer alongside verbatim supporting excerpts and source citations.
6. See when evidence is conflicting or insufficient.

## Product principles

- **Evidence-first:** factual claims must be supported by retrieved source passages.
- **Traceability:** citations open the exact excerpt and its source location.
- **Abstention:** if retrieval does not produce adequate support, say so clearly.
- **Neutrality:** distinguish documented facts, conflicting accounts, and hypotheses.
- **Privacy-aware:** do not silently persist or transmit uploaded case material.

## Planned MVP

- Multi-file ingestion for PDF and text-based documents.
- Source library with processing status and document metadata.
- Hybrid retrieval (lexical ranking first, semantic retrieval where configured).
- Grounded Q&A with inline citations and expandable excerpts.
- Explicit insufficient-evidence response.
- Contradiction review that places differing source passages side by side.
- Chronological event view based only on dates found in sources.
- Responsive investigation workspace and a fictional demonstration case.

## Initial technical direction

- Next.js + React + TypeScript
- Tailwind CSS for a product-specific design system
- A retrieval layer that returns source IDs, page/section metadata, and exact excerpts
- Optional LLM synthesis behind a server-side provider interface
- Deterministic evidence sufficiency checks before generation
- No mandatory paid API dependency for the core search workflow

The final stack and deployment approach will be validated against the repository and the hackathon's actual rules.

## Trust contract

ForensicQuery is a research aid, not an authority on guilt, identity, or legal conclusions. It must not turn an association, an unverified statement, or a model-generated inference into an established fact. The fictional demo dataset is clearly labelled as synthetic.

## Status

Product direction and initial repository setup. Implementation, tests, and deployment status will be updated as they are verified.

## Local development

Setup instructions will be added with the application scaffold.
