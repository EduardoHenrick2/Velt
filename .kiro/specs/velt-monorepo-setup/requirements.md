# Requirements Document

## Introduction

Velt is a P2P WebRTC mesh video/voice system with ultra-low latency. It uses a Go signaling server and a React/Tauri desktop client, with the "Cyber Ciano" visual identity. This feature sets up the Velt monorepo in two sequential phases. Phase 1 creates the repository, folder structure, ignore rules, and documentation. Phase 2 adds the design system (steering document, Tailwind tokens, global CSS, utilities, and dependencies). Each phase ends with one commit.

The user supplied the full contents of README.md, agents.md, architecture.md, protocol.md, design-system.md, tailwind.config.ts, globals.css, and utils.ts in the original request. Those contents are the source of truth and are reproduced verbatim. This document references them by file name and does not restate them.

## Glossary

- **Setup_Process**: The procedure that creates and commits the Velt monorepo files.
- **Repository**: The git repository named "velt" at the workspace root.
- **Provided_Content**: The exact file contents supplied by the user in the original request for a given file name.
- **Documentation_Files**: README.md, agents.md, .kiro/steering/architecture.md, .kiro/specs/protocol.md, and .kiro/steering/design-system.md.
- **Placeholder_Directory**: A directory that must exist in the structure but has no specified file content. It is tracked in git with an empty `.gitkeep` file.
- **Palette**: The fixed Cyber Ciano colors: background #0B0E14, cards #131822, accent #00E5FF, text #F3F4F6, hover #33EBFF, active #00B8CC, glow rgba(0,229,255,0.15), border #1F2937, secondary text #9CA3AF, muted #6B7280, error #FF3860, success #10B981, warning #F59E0B.
- **Tailwind_Config**: The file client/tailwind.config.ts.
- **Global_Styles**: The file client/src/styles/globals.css.
- **Utils_Module**: The file client/src/lib/utils.ts.
- **Client**: The npm package in the client/ directory.
- **Quality_Color**: The hex color returned by getQualityColor for a given bitrate.

## Requirements

### Requirement 1: Initialize the repository

**User Story:** As a developer, I want a git repository named "velt", so that all project files are version controlled from the start.

#### Acceptance Criteria

1. WHEN the Setup_Process starts, THE Setup_Process SHALL run `git init` at the workspace root to create the Repository.
2. THE Setup_Process SHALL identify the Repository by the name "velt".
3. IF the workspace root already contains a git repository, THEN THE Setup_Process SHALL reuse the existing Repository and report that it was not re-initialized.

### Requirement 2: Create the folder structure

**User Story:** As a developer, I want the exact monorepo layout, so that server, client, and documentation have defined locations.

#### Acceptance Criteria

1. THE Setup_Process SHALL create the directories `.kiro/steering`, `.kiro/specs`, `server/cmd/server`, `server/internal/hub`, `server/internal/models`, `client/src/components`, `client/src/hooks`, `client/src/services`, `client/src/store`, `client/src/types`, `client/src/styles`, `client/src/lib`, `client/src-tauri/src`, `client/src-tauri/capabilities`, and `docs`.
2. THE Setup_Process SHALL create the empty files `server/Dockerfile`, `server/.dockerignore`, `server/go.mod`, `client/src/App.tsx`, `client/src-tauri/Cargo.toml`, `client/src-tauri/tauri.conf.json`, `client/package.json`, and `client/vite.config.ts`.
3. WHEN a directory in the structure has no specified file, THE Setup_Process SHALL add an empty `.gitkeep` file so that git tracks the directory.
4. THE Setup_Process SHALL create no files or directories beyond those specified in this document, the Documentation_Files, and the `.gitkeep` files of Requirement 2.3.

### Requirement 3: Configure git ignore rules

**User Story:** As a developer, I want build artifacts and secrets excluded from git, so that the Repository stays clean and safe.

#### Acceptance Criteria

1. THE Setup_Process SHALL create a `.gitignore` file at the workspace root containing the entries `node_modules/`, `dist/`, `target/`, `*.exe`, `.env`, `.DS_Store`, `Thumbs.db`, and `.kiro/logs/`.
2. WHEN a file matching any entry of Requirement 3.1 exists in the working tree, THE Repository SHALL exclude that file from `git status` untracked output.

### Requirement 4: Create the README

**User Story:** As a new contributor, I want a README that explains Velt, so that I can understand the project and find the key documents.

#### Acceptance Criteria

1. THE Setup_Process SHALL create README.md with the Provided_Content for README.md, adjusted only as needed to satisfy criteria 4.2 to 4.5.
2. THE README.md SHALL contain the title "Velt" and the subtitle "Sistema de vídeo/voz P2P de ultra-baixa latência".
3. THE README.md SHALL describe the hybrid decentralized architecture.
4. THE README.md SHALL list the stack Go, React, Tauri, and Docker.
5. THE README.md SHALL link to agents.md, .kiro/steering/architecture.md, .kiro/specs/protocol.md, and .kiro/steering/design-system.md.
6. IF a link target in README.md does not exist in the Repository at the time of the final commit, THEN THE Setup_Process SHALL report the broken link.

### Requirement 5: Reproduce Phase 1 documentation verbatim

**User Story:** As a project owner, I want my architecture, protocol, and agent documents preserved exactly, so that the documented decisions are not altered.

#### Acceptance Criteria

1. THE Setup_Process SHALL create `.kiro/steering/architecture.md` with content byte-identical to the Provided_Content for architecture.md.
2. THE Setup_Process SHALL create `agents.md` with content byte-identical to the Provided_Content for agents.md.
3. THE Setup_Process SHALL create `.kiro/specs/protocol.md` with content byte-identical to the Provided_Content for protocol.md.
4. WHEN any later step runs, THE Setup_Process SHALL leave the three files of this requirement unmodified.

### Requirement 6: Commit Phase 1

**User Story:** As a developer, I want Phase 1 captured in one commit, so that the history shows the repository setup as a single step.

#### Acceptance Criteria

1. WHEN Requirements 1 to 5 are satisfied, THE Setup_Process SHALL stage the Phase 1 files by explicit path.
2. WHEN the Phase 1 files are staged, THE Setup_Process SHALL create a commit with the message "feat: init velt monorepo with architecture, protocol and agents".
3. THE Setup_Process SHALL create the Phase 1 commit before any Phase 2 file is created.
4. IF the commit fails, THEN THE Setup_Process SHALL report the error and not start Phase 2.

### Requirement 7: Add the design system document

**User Story:** As a designer, I want the design system document in the steering folder, so that the visual rules guide all UI work.

#### Acceptance Criteria

1. THE Setup_Process SHALL create `.kiro/steering/design-system.md` with content byte-identical to the Provided_Content for design-system.md.
2. WHEN any later step runs, THE Setup_Process SHALL leave `.kiro/steering/design-system.md` unmodified.

### Requirement 8: Create the Tailwind configuration

**User Story:** As a frontend developer, I want Tailwind configured with the Velt tokens, so that components use the Cyber Ciano identity consistently.

#### Acceptance Criteria

1. THE Setup_Process SHALL create client/tailwind.config.ts with the Provided_Content for tailwind.config.ts.
2. THE Tailwind_Config SHALL define the `velt` color namespace using the Palette values.
3. THE Tailwind_Config SHALL define the font families Inter and JetBrains Mono.
4. THE Tailwind_Config SHALL define the border radii 4px, 6px, 8px, and 12px.
5. THE Tailwind_Config SHALL define the box shadows `sm`, `md`, `lg`, `glow`, and `glow-strong`.
6. THE Tailwind_Config SHALL define the transition durations `fast` 150ms, `base` 200ms, `slow` 300ms, and `slower` 500ms.
7. THE Tailwind_Config SHALL define the animations `pulse-ciano`, `fade-in`, `scale-in`, and `slide-in-right`, each with a matching keyframes definition.
8. THE Tailwind_Config SHALL define the font size scale 12px, 14px, 16px, 18px, 20px, 24px, and 30px.

### Requirement 9: Create the global styles

**User Story:** As a frontend developer, I want global CSS variables and component classes, so that Velt UI elements share one look.

#### Acceptance Criteria

1. THE Setup_Process SHALL create client/src/styles/globals.css with the Provided_Content for globals.css.
2. THE Global_Styles SHALL define CSS variables prefixed `--velt-` for every Palette color.
3. THE Global_Styles SHALL define the classes `velt-card`, `velt-btn-primary`, `velt-btn-secondary`, `velt-btn-danger`, `velt-video-tile`, `velt-tech-text`, and `velt-tooltip`.
4. THE Global_Styles SHALL define `velt-status-*` classes for the connecting and disconnected states and for the quality levels.
5. THE Global_Styles SHALL define the `velt-video-tile` modifiers for the speaking state (cyan border with pulsing glow) and the muted state (dark overlay with red icon).
6. THE Global_Styles SHALL define `velt-badge` variants.
7. WHILE the user's system has `prefers-reduced-motion: reduce` set, THE Global_Styles SHALL disable or minimize animations and transitions.

### Requirement 10: Create the utility module

**User Story:** As a frontend developer, I want shared helper functions, so that class merging, formatting, and quality coloring behave the same everywhere.

#### Acceptance Criteria

1. THE Setup_Process SHALL create client/src/lib/utils.ts with the Provided_Content for utils.ts.
2. THE Utils_Module SHALL export the functions `cn`, `formatBitrate`, `formatLatency`, `getQualityColor`, `generateParticipantId`, and `isTauri`.
3. WHEN `cn` receives class values, THE Utils_Module SHALL merge them with clsx and resolve Tailwind conflicts with tailwind-merge.
4. WHEN `getQualityColor` receives a bitrate of 6 Mbps or more, THE Utils_Module SHALL return #10B981.
5. WHEN `getQualityColor` receives a bitrate of at least 3 Mbps and less than 6 Mbps, THE Utils_Module SHALL return #00E5FF.
6. WHEN `getQualityColor` receives a bitrate of at least 1 Mbps and less than 3 Mbps, THE Utils_Module SHALL return #F59E0B.
7. WHEN `getQualityColor` receives a bitrate of less than 1 Mbps, THE Utils_Module SHALL return #FF3860.
8. THE Utils_Module SHALL return, for `isTauri`, a boolean that is true only when the code runs inside a Tauri window.
9. WHEN `generateParticipantId` is called repeatedly, THE Utils_Module SHALL return a different string on each call.

### Requirement 11: Install client dependencies

**User Story:** As a frontend developer, I want clsx and tailwind-merge installed, so that the utility module compiles.

#### Acceptance Criteria

1. WHEN the Setup_Process installs dependencies, THE Setup_Process SHALL run the npm install of `clsx` and `tailwind-merge` in the client/ directory.
2. WHEN installation succeeds, THE Client package.json SHALL list `clsx` and `tailwind-merge` under dependencies.
3. IF installation fails, THEN THE Setup_Process SHALL report the error and not create the Phase 2 commit.
4. THE `.gitignore` of Requirement 3 SHALL keep `client/node_modules/` out of the Phase 2 commit.

### Requirement 12: Preserve the Palette and Velt states

**User Story:** As a designer, I want the palette and state visuals fixed, so that the brand stays consistent.

#### Acceptance Criteria

1. THE Tailwind_Config, THE Global_Styles, and THE Utils_Module SHALL use only the Palette values for colors.
2. THE Global_Styles SHALL style the speaking state with a cyan border and a pulsing glow.
3. THE Global_Styles SHALL style the muted state with a dark overlay and a red icon.
4. THE Global_Styles SHALL style the connecting state with a cyan pulse.
5. THE Global_Styles SHALL style the disconnected state in red.
6. THE Global_Styles SHALL map the quality colors green, cyan, amber, and red to the thresholds in Requirement 10.4 to 10.7.

### Requirement 13: Commit Phase 2 and report history

**User Story:** As a developer, I want Phase 2 captured in one commit and the history reported, so that I can verify both phases landed in order.

#### Acceptance Criteria

1. WHEN Requirements 7 to 12 are satisfied, THE Setup_Process SHALL stage the Phase 2 files by explicit path.
2. WHEN the Phase 2 files are staged, THE Setup_Process SHALL create a commit with the message "feat: add cyber ciano design system and tokens".
3. THE Setup_Process SHALL include in the Phase 2 commit only design-system.md, tailwind.config.ts, globals.css, utils.ts, client/package.json, and the npm lock file generated by installation.
4. WHEN the Phase 2 commit is created, THE Setup_Process SHALL run `git log --oneline` and return its output as the final result.
5. THE Setup_Process SHALL produce a history in which the Phase 1 commit precedes the Phase 2 commit.
