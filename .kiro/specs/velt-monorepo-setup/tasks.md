# Implementation Plan: Velt Monorepo Setup

## Overview

This plan creates the Velt monorepo in two phases with one commit each. Phase 1 covers git init, folder structure, `.gitignore`, and the documentation files. Phase 2 covers the design system document, Tailwind config, global CSS, utility module, and the `clsx`/`tailwind-merge` install. The utility module is TypeScript, so no language question applies.

Content rule for every verbatim file (README.md, agents.md, architecture.md, protocol.md, design-system.md, tailwind.config.ts, globals.css, utils.ts): write the Provided_Content from the user's original request in a single whole-file write, with no edits, except the README adjustments allowed by Requirement 4. If the Provided_Content for any of these files is not available in context, STOP and ask the user for it. Never write placeholder or invented content.

Staging rule: always stage by explicit path. Never use `git add -A` or `git add .`.

## Tasks

- [ ] 1. Initialize the repository
  - If `.git` exists at the workspace root, skip `git init` and report that the existing repository is reused. Otherwise run `git init`.
  - _Requirements: 1.1, 1.2, 1.3_

- [ ] 2. Create the folder structure
  - [ ] 2.1 Create directories, empty stub files, and `.gitkeep` placeholders
    - Create `.kiro/steering`, `.kiro/specs`, `server/cmd/server`, `server/internal/hub`, `server/internal/models`, `client/src/components`, `client/src/hooks`, `client/src/services`, `client/src/store`, `client/src/types`, `client/src/styles`, `client/src/lib`, `client/src-tauri/src`, `client/src-tauri/capabilities`, and `docs`.
    - Create zero-byte files `server/Dockerfile`, `server/.dockerignore`, `server/go.mod`, `client/src/App.tsx`, `client/src-tauri/Cargo.toml`, `client/src-tauri/tauri.conf.json`, `client/package.json`, and `client/vite.config.ts`.
    - Add an empty `.gitkeep` only to directories that receive no other file in any phase. Directories that do not get `.gitkeep`: `.kiro/steering`, `.kiro/specs`, `server`, `client/src`, `client/src/styles`, `client/src/lib`, and the parents of the stub files. Directories that get `.gitkeep`: `server/cmd/server`, `server/internal/hub`, `server/internal/models`, `client/src/components`, `client/src/hooks`, `client/src/services`, `client/src/store`, `client/src/types`, `client/src-tauri/src`, `client/src-tauri/capabilities`, `docs`.
    - Create nothing beyond the specified paths.
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

- [ ] 3. Write Phase 1 content files
  - [ ] 3.1 Create `.gitignore` at the workspace root
    - Entries: `node_modules/`, `dist/`, `target/`, `*.exe`, `.env`, `.DS_Store`, `Thumbs.db`, `.kiro/logs/`.
    - _Requirements: 3.1, 3.2_

  - [ ] 3.2 Write `.kiro/steering/architecture.md`, `agents.md`, and `.kiro/specs/protocol.md` verbatim
    - Byte-identical to the Provided_Content. Stop and ask the user if any content is missing.
    - _Requirements: 5.1, 5.2, 5.3_

  - [ ] 3.3 Write `README.md`
    - Start from the Provided_Content. Adjust only to ensure: title "Velt", subtitle "Sistema de vídeo/voz P2P de ultra-baixa latência", hybrid decentralized architecture description, stack Go, React, Tauri, Docker, and links to `agents.md`, `.kiro/steering/architecture.md`, `.kiro/specs/protocol.md`, `.kiro/steering/design-system.md`.
    - Check each link target. Report any that does not exist at final commit time. `design-system.md` is created in Phase 2, so expect it to be missing at the Phase 1 commit and present at the Phase 2 commit.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [ ] 4. Commit Phase 1
  - [ ] 4.1 Stage Phase 1 files by explicit path and commit
    - Stage `.gitignore`, `README.md`, `agents.md`, `.kiro/steering/architecture.md`, `.kiro/specs/protocol.md`, all `.gitkeep` files, and the zero-byte stub files from task 2.1 (including the empty `client/package.json`).
    - Commit with message `feat: init velt monorepo with architecture, protocol and agents`.
    - On failure, report the git error verbatim and do not start Phase 2.
    - Do not modify the three Requirement 5 files in any later task.
    - _Requirements: 5.4, 6.1, 6.2, 6.3, 6.4_

- [ ] 5. Checkpoint - Phase 1 committed
  - Ensure the Phase 1 commit exists and the working tree is clean. Ask the user if questions arise.

- [ ] 6. Write Phase 2 design system files
  - [ ] 6.1 Write `.kiro/steering/design-system.md` verbatim
    - Byte-identical to the Provided_Content. Stop and ask the user if missing. Do not modify it afterward.
    - _Requirements: 7.1, 7.2_

  - [ ] 6.2 Write `client/tailwind.config.ts` verbatim
    - Must contain the `velt` color namespace, Inter and JetBrains Mono fonts, radii 4/6/8/12px, shadows `sm`, `md`, `lg`, `glow`, `glow-strong`, durations `fast` 150ms, `base` 200ms, `slow` 300ms, `slower` 500ms, animations `pulse-ciano`, `fade-in`, `scale-in`, `slide-in-right` with keyframes, and the font size scale 12 to 30px.
    - Verify these elements are present after writing.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 12.1_

  - [ ] 6.3 Write `client/src/styles/globals.css` verbatim
    - Must contain `--velt-*` variables for every Palette color, the classes `velt-card`, `velt-btn-primary`, `velt-btn-secondary`, `velt-btn-danger`, `velt-video-tile`, `velt-tech-text`, `velt-tooltip`, `velt-status-*` classes, `velt-badge` variants, speaking and muted tile modifiers, connecting cyan pulse, disconnected red, and a `prefers-reduced-motion: reduce` block.
    - Verify these elements are present after writing.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

  - [ ] 6.4 Write `client/src/lib/utils.ts` verbatim
    - Must export `cn` (clsx plus tailwind-merge), `formatBitrate`, `formatLatency`, `getQualityColor` (6 Mbps or more `#10B981`, 3 to under 6 `#00E5FF`, 1 to under 3 `#F59E0B`, under 1 `#FF3860`), `generateParticipantId`, and `isTauri`.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 12.1, 12.6_

- [ ] 7. Install client dependencies
  - [ ] 7.1 Make `client/package.json` valid and run npm install
    - Replace the zero-byte `client/package.json` with `{"name": "client", "version": "0.0.1", "private": true}`, because npm cannot parse an empty file.
    - Run `npm install clsx tailwind-merge` with cwd `client/`.
    - Confirm both packages are under `dependencies` and a lock file was generated. Confirm `client/node_modules/` is ignored by git.
    - On failure, report the error and skip the Phase 2 commit.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [ ] 8. Commit Phase 2 and report history
  - [ ] 8.1 Stage Phase 2 files by explicit path, commit, and run `git log --oneline`
    - Stage only `.kiro/steering/design-system.md`, `client/tailwind.config.ts`, `client/src/styles/globals.css`, `client/src/lib/utils.ts`, `client/package.json`, and `client/package-lock.json`.
    - Commit with message `feat: add cyber ciano design system and tokens`.
    - Run `git log --oneline`, confirm the Phase 1 commit precedes the Phase 2 commit, and return the output as the final result.
    - Re-check the README links now that `design-system.md` exists.
    - _Requirements: 4.6, 13.1, 13.2, 13.3, 13.4, 13.5_

- [ ] 9. Verify the utility module (optional, outside the two commits)
  - Test files and dev dependencies added here fall outside the Requirement 13.3 commit scope. Run them locally and do not add them to the Phase 1 or Phase 2 commits unless the user asks.
  - [ ]* 9.1 Set up the test tooling in `client/`
    - Add `vitest` and `fast-check` as dev dependencies. Create the test directory `client/src/lib/__tests__/`.
    - _Requirements: 10.2_

  - [ ]* 9.2 Write property test for `getQualityColor`
    - **Property 1: `getQualityColor` maps bitrate ranges to the correct fixed color**
    - Use four interval generators and include boundaries 1_000_000, 3_000_000, 6_000_000. Run at least 100 iterations. Tag with `// Feature: velt-monorepo-setup, Property 1: ...`.
    - **Validates: Requirements 10.4, 10.5, 10.6, 10.7, 12.6**

  - [ ]* 9.3 Write property test for `cn`
    - **Property 2: `cn` resolves conflicting Tailwind utility classes to the last one and drops falsy inputs**
    - Generate arrays mixing falsy values with conflicting class pairs such as `p-2` and `p-4`. Run at least 100 iterations.
    - **Validates: Requirements 10.3**

  - [ ]* 9.4 Write property test for `generateParticipantId`
    - **Property 3: `generateParticipantId` produces unique values across repeated calls**
    - Generate N between 2 and 200 and assert `new Set(results).size === N`.
    - **Validates: Requirements 10.9**

  - [ ]* 9.5 Write unit tests for `formatBitrate`, `formatLatency`, `isTauri`, and `package.json`
    - Concrete input and output examples for the formatters. Test `isTauri` with the Tauri global mocked present and absent. Assert `client/package.json` is valid JSON with `clsx` and `tailwind-merge` under `dependencies`.
    - _Requirements: 10.2, 10.8, 11.2_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Verbatim content comes from the user's original request. If any of it is unavailable, stop and ask the user.
- Property tests validate Properties 1 to 3 from the design. All other requirements are verified by the checks listed in the tasks.
- This workflow only creates the plan. Start execution by opening this file and clicking "Start task" next to a task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6.1", "6.2", "6.3", "6.4"] },
    { "id": 6, "tasks": ["7.1"] },
    { "id": 7, "tasks": ["8.1"] },
    { "id": 8, "tasks": ["9.1"] },
    { "id": 9, "tasks": ["9.2", "9.3", "9.4", "9.5"] },
    { "id": 10, "tasks": ["10"] }
  ]
}
```
