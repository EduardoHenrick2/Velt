# Design Document

## Overview

This design describes the two-phase procedure that creates the Velt monorepo and commits it to git. The procedure is an **execution script**, not an application: it creates directories and files, writes fixed content into them, runs `git` and `npm` commands, and reports results. There is no server to run and no UI to render during this feature; the "product" of this feature is the repository itself.

- **Phase 1** — repository init, folder structure, `.gitkeep` placeholders, empty stub files, `.gitignore`, the four verbatim documentation files (`README.md`, `agents.md`, `.kiro/steering/architecture.md`, `.kiro/specs/protocol.md`), and one commit.
- **Phase 2** — the verbatim design-system document, the three verbatim design-system source files (`client/tailwind.config.ts`, `client/src/styles/globals.css`, `client/src/lib/utils.ts`), the `clsx`/`tailwind-merge` npm install, and one commit.

Phase 2 depends on Phase 1 having committed successfully (Requirement 6.3). Nothing in Phase 2 edits a Phase 1 file (Requirement 5.4, 7.2).

### Source of verbatim content

The exact bytes for `README.md`, `agents.md`, `architecture.md`, `protocol.md`, `design-system.md`, `tailwind.config.ts`, `globals.css`, and `utils.ts` are not re-derived or re-generated during execution — they were supplied by the user in the original request and are the `Provided_Content` referenced throughout `requirements.md`. The executing agent carries that content forward from the conversation and writes it to disk unchanged using a single whole-file write per target path (no templating, no line-by-line reconstruction). This is the only correct way to satisfy the byte-identical criteria in Requirements 4, 5, 7, 8, 9, and 10: any re-typing or paraphrasing of that content would violate "byte-identical" / "Provided_Content" and must not happen.

If, at execution time, the full Provided_Content for any one of these files is not present in context, the Setup_Process must stop and ask the user to supply it rather than inventing placeholder content, because invented content can never satisfy "byte-identical to the Provided_Content."

## Architecture

The Setup_Process is a single linear pipeline with a hard gate between the two phases:

```mermaid
flowchart TD
    A[Start] --> B[Req 1: git init or detect existing repo]
    B --> C[Req 2: create directories + .gitkeep + empty stub files]
    C --> D[Req 3: write .gitignore]
    D --> E[Req 4-5: write README.md, agents.md,\narchitecture.md, protocol.md]
    E --> F[Req 6: git add -- explicit paths; git commit Phase 1]
    F -->|commit failed| F1[Report error, STOP before Phase 2]
    F -->|commit succeeded| G[Req 7: write design-system.md]
    G --> H[Req 8-10: write tailwind.config.ts,\nglobals.css, utils.ts]
    H --> I[Req 11: npm install clsx tailwind-merge in client/]
    I -->|install failed| I1[Report error, do NOT commit Phase 2]
    I -->|install succeeded| J[Req 13: git add -- explicit paths; git commit Phase 2]
    J --> K[Req 13.4: git log --oneline, return as result]
```

Key architectural decisions:

- **Explicit path staging, never `git add -A`/`git add .`** — Requirement 2.4 forbids creating anything beyond the specified set, and Requirement 13.3 restricts the Phase 2 commit to a named file list. Staging by explicit path per requirement is the only way both constraints are jointly satisfiable, and it also prevents accidentally committing `client/node_modules/`.
- **Phase gate is a hard stop, not a rollback** — Requirement 6.4 says report and do not start Phase 2; it does not ask for Phase 1 to be undone. So a failed Phase 1 commit leaves whatever was written on disk (uncommitted) and simply halts.
- **npm install happens before the Phase 2 commit, and the commit is skipped on failure** (Requirement 11.3) — this guarantees the Phase 2 commit never lands with a package.json that doesn't actually install.

## Components and Interfaces

The Setup_Process is organized into five responsibilities. These are not necessarily separate source files — for a one-shot setup script they may be one sequential procedure — but each has a distinct contract:

### 1. RepoInitializer (Requirement 1)
- Input: workspace root path.
- Behavior: run `git init` if `.git` does not exist; otherwise skip init and report reuse.
- Output: confirmation that a Repository usable for subsequent `git` commands exists.

### 2. StructureBuilder (Requirement 2)
- Input: the fixed directory list and fixed empty-file list from Requirement 2.1/2.2.
- Behavior: create every directory in the list; for any directory in that list that received no other file from any requirement, write a `.gitkeep` file into it; create the named empty files.
- Output: a path manifest, used later to detect "created something not specified" violations of Requirement 2.4.
- Note on "no other file": a directory such as `client/src/styles` receives `globals.css` in Phase 2, so it must **not** get a `.gitkeep`; a directory such as `server/internal/hub` receives nothing from any requirement, so it **does** get a `.gitkeep`. The determination is: list every directory from 2.1, subtract every directory that is the parent of a file created anywhere else in this design (2.2 stub files, Phase 1 docs, Phase 2 design-system files) — the remainder gets `.gitkeep`.

### 3. ContentWriter (Requirements 3, 4, 5, 7, 8, 9, 10)
- Input: target path + Provided_Content (verbatim) or, for `.gitignore`, the fixed entry list in Requirement 3.1.
- Behavior: write the full file content in one operation. For the four Requirement 5 files and the Requirement 7 file, the writer performs no transformation at all. For `README.md`, the writer may adjust only what Requirement 4.2–4.5 explicitly require (title/subtitle, architecture description, stack list, links) on top of the Provided_Content baseline — everything else in the Provided_Content is preserved.
- Output: files on disk; for README.md, a link-check result (Requirement 4.6).

### 4. DependencyInstaller (Requirement 11)
- Input: `client/package.json` (created empty in Requirement 2.2, then must be valid JSON before this step, since `npm install` requires a parseable manifest — see Data Models below), package list `["clsx", "tailwind-merge"]`.
- Behavior: run `npm install clsx tailwind-merge` with cwd `client/`.
- Output: success/failure; on success, `client/package.json` has both packages under `dependencies` and a lockfile exists; on failure, an error report and an abort signal that prevents Requirement 13 from running.

### 5. CommitManager (Requirements 6, 13)
- Input: an explicit file-path list for the phase, a commit message.
- Behavior: `git add <path> <path> ...` for exactly the listed paths, then `git commit -m "<message>"`. On failure, report the git error verbatim and set the abort signal for that phase.
- Output: commit result; for Phase 2 only, also runs `git log --oneline` and returns its stdout as the Setup_Process's final result (Requirement 13.4).

## Data Models

This feature has no runtime application data model (no database, no network messages). The only structured "data" are:

### File manifest (conceptual, used for validation / Requirement 2.4)

| Field | Type | Description |
|---|---|---|
| path | string | Repository-relative path |
| kind | `dir` \| `file` | Directory vs file |
| origin | enum | Which requirement created it (`req2-dir`, `req2-stub`, `req2-gitkeep`, `req4-5-doc`, `req7-design-doc`, `req8-tailwind`, `req9-css`, `req10-utils`, `req3-gitignore`) |

### `client/package.json` shape

Requirement 2.2 requires `client/package.json` to be created as an "empty file." Requirement 11.1 then requires running `npm install` inside `client/`, and `npm install` requires `package.json` to contain a valid JSON object (at minimum `{}`); a zero-byte file makes `npm install` fail with a JSON parse error, which would trip Requirement 11.3 immediately and block the Phase 2 commit. To reconcile "empty" (2.2) with "installable" (11.1–11.2), the ContentWriter treats "empty" as *no application code/config beyond the minimum valid manifest* and writes:

```json
{
  "name": "client",
  "version": "0.0.1",
  "private": true
}
```

This is the smallest manifest that is valid JSON, names the package, and is marked private (it is a desktop client, not a published package) — it introduces no dependencies, scripts, or other content, so it still satisfies the spirit of "empty" in Requirement 2.2. After Requirement 11 runs, `npm install` adds:

```json
{
  "name": "client",
  "version": "0.0.1",
  "private": true,
  "dependencies": {
    "clsx": "^<resolved>",
    "tailwind-merge": "^<resolved>"
  }
}
```

satisfying Requirement 11.2. The generated lockfile (`client/package-lock.json`, or `pnpm-lock.yaml`/`yarn.lock` if the chosen package manager differs) is tracked as part of the Phase 2 commit per Requirement 13.3 ("the npm lock file generated by installation").

The other Requirement 2.2 stub files (`server/Dockerfile`, `server/.dockerignore`, `server/go.mod`, `client/src/App.tsx`, `client/src-tauri/Cargo.toml`, `client/src-tauri/tauri.conf.json`, `client/vite.config.ts`) have no such downstream consumer in this feature, so they remain genuinely zero-byte.

### Design tokens (`Tailwind_Config`, `Global_Styles`, `Utils_Module`)

These are not modeled abstractly here because their exact shape is dictated byte-for-byte by the user's Provided_Content (Requirements 8, 9, 10); the design does not re-specify the palette, class names, or function signatures beyond what `requirements.md` already fixes in the Glossary (`Palette`) and Requirements 8–10, 12. The one place this design adds a concrete contract is the `Utils_Module` function signatures, because they are exercised by the correctness properties below:

```ts
function cn(...inputs: ClassValue[]): string
function formatBitrate(bitsPerSecond: number): string
function formatLatency(ms: number): string
function getQualityColor(bitrate: number): string // hex
function generateParticipantId(): string
function isTauri(): boolean
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

This form of testing applies only to the pure, varying-input functions in `client/src/lib/utils.ts` (Requirement 10.3, 10.4–10.7, 10.9). Every other requirement in this feature — repository init, folder/file layout, `.gitignore` effect, verbatim/byte-identical document content, Tailwind/CSS token structure, npm install, and git commit sequencing — is a fixed, declarative, one-shot setup action with no meaningful input space (see prework analysis performed for this design), and is covered instead by example-based and integration tests in the Testing Strategy below.

### Property 1: `getQualityColor` maps bitrate ranges to the correct fixed color

For any non-negative bitrate value, `getQualityColor` returns `#10B981` when the bitrate is at least 6 Mbps, `#00E5FF` when it is at least 3 Mbps and less than 6 Mbps, `#F59E0B` when it is at least 1 Mbps and less than 3 Mbps, and `#FF3860` when it is less than 1 Mbps.

**Validates: Requirements 10.4, 10.5, 10.6, 10.7, 12.6**

### Property 2: `cn` resolves conflicting Tailwind utility classes to the last one and drops falsy inputs

For any list of class-name inputs that includes falsy values (`undefined`, `null`, `false`, `""`) interspersed with valid Tailwind class strings, including at least one pair of same-property conflicting utilities (e.g. `p-2` and `p-4`), `cn` returns a string that contains none of the falsy-derived content, and for each conflicting pair contains only the class that appears later in the input order.

**Validates: Requirements 10.3**

### Property 3: `generateParticipantId` produces unique values across repeated calls

For any number of calls N (N ≥ 2) made in sequence with no arguments, the N returned values are pairwise distinct.

**Validates: Requirements 10.9**

No further properties are specified for `formatBitrate`/`formatLatency` (no acceptance criterion in `requirements.md` fixes their output format beyond "format X") or for `isTauri` (its branch depends on a mocked global, not on generated input); these are covered by example-based unit tests instead.

## Error Handling

| Failure point | Requirement | Handling |
|---|---|---|
| `git init` when `.git` already exists | 1.3 | Not an error: detect, skip init, report reuse |
| Any required file content missing from conversation context at write time | (supports 4, 5, 7, 8, 9, 10) | Stop and ask the user for the missing Provided_Content; never write placeholder/invented content |
| Broken link target in README.md at final-commit time | 4.6 | Report the broken link; this is a report, not a hard abort — the commit proceeding is left to Requirement 6, which only gates on 1–5 being "satisfied" |
| Phase 1 `git add`/`git commit` failure | 6.4 | Report the git error verbatim; do not create any Phase 2 file; stop |
| `npm install` failure (registry unreachable, invalid manifest, resolution conflict) | 11.3 | Report the error; do not stage or create the Phase 2 commit; leave Phase 2 source files on disk uncommitted |
| Phase 2 `git add`/`git commit` failure | 13 (by symmetry with 6.4) | Report the git error verbatim; do not run `git log --oneline` as a success result |
| Attempt to create a path outside the Requirement 2 manifest | 2.4 | Treat as a design/implementation bug in the Setup_Process itself — the StructureBuilder's manifest is the single source of truth for what may be created, so this should be prevented by construction rather than caught at runtime |

## Testing Strategy

**Property tests** (apply only to `client/src/lib/utils.ts`, once that file exists after Phase 2):
- Use a JavaScript/TypeScript property-based testing library (`fast-check`) rather than hand-rolled randomization.
- Each property test runs a minimum of 100 iterations.
- Each test is tagged with a comment referencing the design property it checks, e.g.:
  - `// Feature: velt-monorepo-setup, Property 1: getQualityColor maps bitrate ranges to the correct fixed color`
  - `// Feature: velt-monorepo-setup, Property 2: cn resolves conflicting Tailwind utility classes to the last one and drops falsy inputs`
  - `// Feature: velt-monorepo-setup, Property 3: generateParticipantId produces unique values across repeated calls`
- Property 1 generates bitrates via four interval generators (one per threshold band, including the exact boundary values 1_000_000, 3_000_000, 6_000_000) so boundary behavior is exercised, not just interior values.
- Property 2 generates random arrays mixing falsy values with class-name strings drawn from a small fixed pool of conflicting Tailwind utility pairs, so "last one wins" can be checked deterministically.
- Property 3 generates a random call count N in a bounded range (e.g. 2–200) and asserts `new Set(results).size === N`.

**Example/unit tests** (cover everything else):
- `formatBitrate` / `formatLatency`: a handful of concrete input → expected-string examples.
- `isTauri`: one example with the Tauri global mocked present, one with it absent.
- `client/package.json`: after Requirement 11, assert it is valid JSON and contains `clsx` and `tailwind-merge` under `dependencies`.
- Tailwind config / global CSS / design-system doc / architecture / protocol / agents / README: snapshot or substring assertions that the written file is byte-identical (or, for README, contains the required title, subtitle, stack list, and links) to the Provided_Content, since these are fixed verbatim content rather than computed values.

**Integration/smoke tests** (cover the scripted setup actions):
- Run the full Setup_Process against a scratch directory and assert: `.git` exists; the exact directory/file set from Requirement 2 exists and no extra paths exist; `.gitignore` causes a dummy `node_modules/foo` and a dummy `.env` to be absent from `git status --porcelain`; exactly two commits exist in `git log --oneline`, in Phase-1-then-Phase-2 order, with the exact required messages; the Phase 1 commit's file list matches Requirement 6's scope and the Phase 2 commit's file list matches exactly the six items in Requirement 13.3 (including the lockfile, excluding `node_modules/`).
- Run the "existing repo" branch (Requirement 1.3) by pre-creating `.git` and asserting `git init` is skipped and reuse is reported.
- Run the `npm install` failure branch (e.g. by pointing at an unreachable registry or an intentionally invalid `package.json`) and assert no Phase 2 commit is created.
