# Requirements Document

## Introduction

This feature adds the essential client libraries for Velt WebRTC work and a real-time connection quality monitor. It consists of three parts: installing dependencies in client/, a React hook `useWebRTCStats` that reads statistics from an RTCPeerConnection, and a `QualityIndicator` component that shows bitrate and latency using the Cyber Ciano design system. The work ends with one commit.

Constraints: existing files are not modified, except client/package.json and the npm lock file, which change as a result of installing dependencies. All TypeScript is strict and uses no `any` type (architecture.md rule). The hook is named `useWebRTCStats` as the user explicitly requested, although architecture.md prefers the `useVelt` prefix for hooks. The first line of each new source file is a comment with the file path.

## Glossary

- **Setup_Process**: The procedure that installs dependencies, creates the new files, and commits them.
- **Client**: The npm package in the client/ directory.
- **Stats_Hook**: The React hook exported from client/src/hooks/useWebRTCStats.ts as `useWebRTCStats`.
- **Quality_Indicator**: The React component exported from client/src/components/QualityIndicator.tsx as `QualityIndicator`.
- **Peer_Connection**: A browser RTCPeerConnection object.
- **Sampling_Interval**: The time between two consecutive getStats() calls. The default is 1000 ms.
- **Bitrate**: Inbound video bytes received per second, expressed in bits per second, computed from the difference of `bytesReceived` between two consecutive samples divided by the elapsed time between them.
- **Latency**: The round-trip time in milliseconds, taken from `currentRoundTripTime` of the nominated candidate pair in the stats report, converted from seconds.
- **Stats_Snapshot**: The object returned by the Stats_Hook containing Bitrate (bps) and Latency (ms), each either a number or null when unavailable.
- **Quality_Color**: The hex color returned by getQualityColor in client/src/lib/utils.ts for a given bitrate.
- **Utils_Module**: The file client/src/lib/utils.ts.
- **Design_System**: The rules in .kiro/steering/design-system.md.
- **Required_Libraries**: webrtc-adapter, @radix-ui/react-dialog, @radix-ui/react-dropdown-menu, @radix-ui/react-tooltip, framer-motion, lucide-react, and zustand.
- **Existing_Files**: All files in the Repository before the Setup_Process starts, except client/package.json and the npm lock file.

## Requirements

### Requirement 1: Install the required libraries

**User Story:** As a frontend developer, I want the essential WebRTC and UI libraries installed, so that I can build advanced Velt features.

#### Acceptance Criteria

1. WHEN the Setup_Process installs dependencies, THE Setup_Process SHALL run npm install of every Required_Library in the client/ directory.
2. WHEN installation succeeds, THE Client package.json SHALL list every Required_Library under dependencies.
3. THE Setup_Process SHALL verify that `clsx` and `tailwind-merge` are listed under dependencies in client/package.json.
4. IF `clsx` or `tailwind-merge` is missing from client/package.json, THEN THE Setup_Process SHALL install the missing package and report that it was missing.
5. IF installation fails, THEN THE Setup_Process SHALL report the error and not create the commit.

### Requirement 2: Collect WebRTC statistics

**User Story:** As a frontend developer, I want a hook that reads statistics from a peer connection, so that components can display connection quality.

#### Acceptance Criteria

1. THE Stats_Hook SHALL accept a Peer_Connection or null as input.
2. WHILE the Stats_Hook receives a non-null Peer_Connection, THE Stats_Hook SHALL call getStats() on the Peer_Connection once per Sampling_Interval.
3. WHEN two consecutive samples are available, THE Stats_Hook SHALL compute the Bitrate as ((bytesReceived of the later sample − bytesReceived of the earlier sample) × 8) divided by the elapsed seconds between the samples.
4. WHEN a stats report contains a nominated candidate pair with `currentRoundTripTime`, THE Stats_Hook SHALL compute the Latency as `currentRoundTripTime` multiplied by 1000.
5. THE Stats_Hook SHALL return a Stats_Snapshot to the calling component.
6. WHEN the first sample is taken and no earlier sample exists, THE Stats_Hook SHALL return a Bitrate of null.
7. IF a stats report contains no inbound video entry, THEN THE Stats_Hook SHALL return a Bitrate of null.
8. IF a stats report contains no nominated candidate pair with `currentRoundTripTime`, THEN THE Stats_Hook SHALL return a Latency of null.
9. IF the difference of `bytesReceived` between two samples is negative, THEN THE Stats_Hook SHALL return a Bitrate of 0 for that sample.
10. IF getStats() rejects, THEN THE Stats_Hook SHALL keep the previous Stats_Snapshot and continue sampling at the next Sampling_Interval.
11. WHEN the Peer_Connection input changes to null or the component unmounts, THE Stats_Hook SHALL stop sampling and clear the sampling timer.
12. WHEN the Peer_Connection input changes to a different Peer_Connection, THE Stats_Hook SHALL discard the earlier sample and return a Stats_Snapshot with Bitrate null and Latency null until new data is available.
13. WHERE a Sampling_Interval option is provided, THE Stats_Hook SHALL use that value in milliseconds instead of the default.

### Requirement 3: Display connection quality

**User Story:** As a call participant, I want to see the current bitrate and latency with a quality color, so that I can judge my connection at a glance.

#### Acceptance Criteria

1. THE Quality_Indicator SHALL display the Bitrate formatted with `formatBitrate` from the Utils_Module.
2. THE Quality_Indicator SHALL display the Latency formatted with `formatLatency` from the Utils_Module.
3. WHEN the Bitrate is 6 Mbps or more, THE Quality_Indicator SHALL use the Quality_Color #10B981.
4. WHEN the Bitrate is at least 3 Mbps and less than 6 Mbps, THE Quality_Indicator SHALL use the Quality_Color #00E5FF.
5. WHEN the Bitrate is at least 1 Mbps and less than 3 Mbps, THE Quality_Indicator SHALL use the Quality_Color #F59E0B.
6. WHEN the Bitrate is less than 1 Mbps, THE Quality_Indicator SHALL use the Quality_Color #FF3860.
7. THE Quality_Indicator SHALL obtain the Quality_Color by calling `getQualityColor` from the Utils_Module.
8. THE Quality_Indicator SHALL apply the CSS class `velt-tech-text` to the text showing Bitrate and Latency.
9. THE Quality_Indicator SHALL merge its class names with the `cn` function from the Utils_Module.
10. IF the Bitrate or the Latency is null, THEN THE Quality_Indicator SHALL display the placeholder "--" for the missing value and use the muted color #6B7280 for the Quality_Color.
11. THE Quality_Indicator SHALL accept a Stats_Snapshot as input, so that the component can be rendered without a Peer_Connection.
12. THE Quality_Indicator SHALL use only Palette colors from the Design_System.

### Requirement 4: Enforce code standards

**User Story:** As a maintainer, I want the new code to follow project rules, so that the codebase stays consistent and type-safe.

#### Acceptance Criteria

1. THE Setup_Process SHALL create client/src/hooks/useWebRTCStats.ts and client/src/components/QualityIndicator.tsx.
2. THE Setup_Process SHALL write, as the first line of each new source file, a comment containing the file path relative to the workspace root.
3. THE Stats_Hook and THE Quality_Indicator SHALL contain no usage of the TypeScript `any` type.
4. WHEN the TypeScript compiler runs in strict mode on the new files, THE Client SHALL report zero type errors for those files.
5. THE Setup_Process SHALL leave all Existing_Files unmodified.

### Requirement 5: Commit and report

**User Story:** As a developer, I want the work captured in a single commit, so that the history shows this feature as one step.

#### Acceptance Criteria

1. WHEN Requirements 1 to 4 are satisfied, THE Setup_Process SHALL stage by explicit path only client/package.json, the npm lock file generated by installation, client/src/hooks/useWebRTCStats.ts, and client/src/components/QualityIndicator.tsx.
2. WHEN the files are staged, THE Setup_Process SHALL create a commit with the message "feat: add webrtc superpowers and quality monitoring".
3. WHEN the commit is created, THE Setup_Process SHALL run `git log --oneline -1` and return its output as the final result.
4. IF the commit fails, THEN THE Setup_Process SHALL report the error.
