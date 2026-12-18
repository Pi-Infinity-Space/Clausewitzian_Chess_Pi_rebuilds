# Clausewitzian Chess Rebuild: Master Blueprint

## 1. Executive summary

This repository contains **Clausewitzian (Dead Carl) Chess**, a two-player, human-versus-human web prototype based on ordinary chess. Its purpose is to let players experience four concepts in a familiar game:

1. **Fog of war** — each player sees their own pieces and only some enemy pieces.
2. **Friction** — a randomly selected class of pieces may be unable to move on a turn.
3. **Force composition** — each player chooses a starting force within a piece-value budget.
4. **Asymmetric ends** — the players may have different, initially hidden victory conditions, so both may win or both may lose.

The code is a useful behavioral prototype, not a production-ready foundation. The most important architectural change in a rebuild is to make the server the trusted owner of game state and rules. Today, clients receive and process the complete board and determine legal moves, visibility, friction, and scoring themselves; hiding pieces in the browser is not actual information privacy.

The companion guide is the main rules/design reference. It reports small internal play tests (12+ participants and 25+ games) that found fog meaningfully changed play, friction was frustrating, and asymmetric victory goals produced interesting behavior. Those observations are anecdotal, not a formal balance study.

## 2. What the current software does

### Player flow and app features

- A player enters a **pseudonymous username**; the login does not authenticate identity.
- The lobby lists connected users and allows one player to invite another. Invitations can be accepted, declined, or rescinded.
- A new two-player game starts with White and Black assigned. Each player composes a force, then readies up; White moves first.
- Players can chat, pass, resign, or leave. Disconnecting is treated approximately as resignation.
- The dashboard displays ongoing games as small, non-interactive boards. Spectating, joining, and replay are not implemented.
- MongoDB receives event documents for such things as login, disconnect, moves, chat, configuration changes, and game over. Live users and games are kept in process memory, so a server restart loses active sessions and games.

### Rules evidenced in the guide and client

- Default composition budget is **42**, default maximum is **16 pieces**, and a non-empty custom force must contain its own King. White's pieces go on ranks 1–2 and Black's on ranks 7–8. The guide says an empty setup uses the standard layout.
- Piece values are configurable by color and type. Default values are Pawn 1, Knight/Bishop 3, Rook 5, Queen 9, King 2.
- Per-piece configuration includes view range, sight strength, jamming value, two threat-visibility controls, friction immunity, and material value.
- Vision is distance-based in all directions. An enemy piece is ordinarily revealed when it is within a friendly piece's view range and the friendly sight strength is at least the strongest jamming value in range. Threat-related settings can reveal enemy attackers or targets as configured. Friendly pieces remain visible.
- A random piece type is current friction and another is shown as next friction. Friction applies to every piece of that type, may repeat, may select a type not on the board, and can be disabled per piece type. Attempting to move an affected piece is rejected. Passing consumes a turn.
- The four victory conditions are **King Capture**, **Three Check**, **Most Material**, and **Most Pieces**. Conditions can differ per player and are normally hidden from the opponent. Material and piece counts are compared at the game end; Three Check requires three checks; King Capture means actually taking the opposing King.
- The default turn cap is 20 full turns (a turn comprises a move by each side). A King capture normally does not end play. If both players have King Capture, the guide says play is unlimited and ends on a King capture.
- The guide says there is no castling; check/checkmate do not end play; there are no draws/stalemates; pawns on the back rank get only a single first move; en passant applies only to pawns starting on the normal second rank; promotion is to Queen only.
- The client tries to handle a move blocked by a hidden piece by stopping one square before it. It also tries to allow capture of a hidden piece when a move lands directly on its square.

### Configuration semantics

Piece configuration is shared with the opponent. Most admin settings (turn cap, budget, and display toggles) are broadcast. Each player's victory condition is a local choice and is not synchronized. The rebuild should preserve this separation unless you choose a different rules experience.

## 3. Audit of repository contents

There are **63 tracked files**. The worktree was clean during inspection. This is a static audit; I did not launch the app because it requires the legacy MongoDB setup, and the repository has no functioning automated test suite.

### Top-level files

| Files | Feedback |
|---|---|
| `README.md` | Explains purpose, prototype status, play-test findings, and BSD-3-Clause terms. Useful orientation, but has typos and incomplete run instructions; it points to the PDF for essentials. Update after rules/stack decisions. |
| `Clausewitzian_Chess_v6.pdf` | Primary rules, design, setup, operation, findings, known issues, and next-step source. Read alongside code because they disagree in places. Preserve its notices and check rights before redistribution. |
| `LICENSE` | Contains BSD-3-Clause text. The guide also includes government-rights/proprietary notices, and bundled items have separate copyright statements; do not assume one file settles every asset/document license. Obtain rights review before publishing derivative materials. |
| `.gitignore` | Ignores logs, runtime data, dependency/build output, and common editor files. Reasonable baseline; add modern test/build outputs and local environment files in the rebuild. |
| `package.json`, `package-lock.json` | App is `DC_Chess` 0.1.0; Node floor is `>=6.9.1`. Express, MongoDB driver, Socket.IO and UUID versions are old; lockfile is v1. There is no start script and `npm test` deliberately exits with “no test specified.” Pin a supported runtime and maintain a real test/build pipeline. |
| `Procfile` | Starts `node app.js`, but the app still expects a locally configured MongoDB and has no deployment hardening. |
| `app.js` | Express serves the client and dashboard; Socket.IO handles lobby, invitations, game messages, chat, and dashboard. In-memory game state is not authoritative or restart-safe. Messages are broadcast globally and the server trusts client-supplied moves, board FEN, scores, identities, and game IDs. Use per-game rooms, authenticated/validated actions, server-side rule evaluation, durable game state, and structured errors. The route fallback names `public/default.html`, which is absent; the static middleware normally serves `public/index.html` first, so this is a latent fallback defect rather than necessarily a root-page outage. |
| `dbconfig.js`, `dbconfig.bat` | Create the old `dcchess` database user with a plaintext example password; the batch file hard-codes a MongoDB 4.0 executable path. Replace with environment-based configuration and supported database provisioning. Never send real credentials in chat. |
| `checknode.bat` | Prints Node/npm versions and pauses; useful only for the old Windows workflow. |
| `npminstall.bat` | Runs `npm install`; works as a convenience wrapper, but no longer needs a dedicated script. |
| `pm2install.bat` | Installs PM2 globally. Prefer a documented deployment setup and pinned tooling rather than a global install batch. |
| `startdb.bat` | Creates a data folder and launches `mongo.exe` (the shell/client), not `mongod`; it does not itself guarantee that the database server is running. |
| `startapp_node.bat`, `startapp_pm2.bat`, `restartapp_pm2.bat`, `stopapp_pm2.bat`, `monitorapp_pm2.bat` | Legacy PM2/Node convenience wrappers. They assume the caller is already in the project directory and rely on PM2 process index `0`; replace with standard npm scripts and deployment documentation. |

### Server/database source

| Files | Feedback |
|---|---|
| `database/mongo.js` | Hard-codes localhost, port, username, password, and database name. Uses callback-era MongoDB driver APIs. Move secrets to environment variables, use modern connection lifecycle handling, and fail visibly if configuration/connection is invalid. |
| `database/README.md` | Explicitly says the database setup is local-only and insecure, and documents hard-coded credentials and old MongoDB setup. It is candid but obsolete; replace it with secure local/dev and production setup instructions. |

### Main game client

| Files | Feedback |
|---|---|
| `public/index.html` | Contains login, lobby, game board, setup and admin forms, chat, and popups in one large page. Fixed viewport/layout assumptions, inline styles, and mixed labels make it hard to maintain and adapt. Keep the workflows, redesign as responsive, accessible components. |
| `public/default.js` | A 2,486-line client script combines UI, chess rules, hidden-information calculation, friction, scores, configuration, chat, and socket protocol. It is the main behavior source but should be decomposed into a pure game engine, server services, and focused UI state. It writes chat/status using HTML strings in places and trusts client-generated data; render untrusted values as text. |
| `public/default.css` | Basic desktop styling; includes legacy/vendor-era rules, commented experimental layout, fixed chat dimensions, and CSS-style `//` comments that browsers do not treat as CSS comments. Replace with responsive, tested styles. |

### Dashboard

| Files | Feedback |
|---|---|
| `dashboard/dashboard.html` | Minimal dashboard shell loading the legacy vendor stack. |
| `dashboard/dashboard.js` | Renders active games and listens to global socket broadcasts. It assumes event order and game state, lacks robust recovery, and interpolates player names into HTML. Make it a read-only authorized view with safe text rendering and optional spectator/replay workflows. |
| `dashboard/dashboard.css` | Minimal fixed 200px board layout; acceptable as a prototype but not a polished responsive dashboard. |

### Bundled browser libraries (all legacy; audit licenses and upgrade/replace deliberately)

| Files | Feedback |
|---|---|
| `public/lib/chess.js`, `public/lib/mins/chess.min.js` | Chess.js-derived engine with local customizations for pass, maximum turns, and King capture behavior. The unminified file generates castling moves and the game-start FEN retains `KQkq`, despite the guide saying castling is unsupported. Its global move-cap implementation also does not literally mean infinity (`"Inf"` becomes a finite 300), so codify and test both rules before replacement. |
| `public/lib/chessboard-0.3.0.js`, `public/lib/chessboard-0.3.0.css`, `public/lib/mins/chessboard-0.3.0.min.js`, `public/lib/mins/chessboard-0.3.0.min.css` | Old board renderer, duplicated minified/unminified distributions. It is a display/drag helper, not the variant rules engine. Replace or wrap behind a board component. |
| `public/lib/jquery-1.11.1.js`, `public/lib/jquery-ui-1.12.1.js`, `public/lib/jquery-ui-1.12.1.css` | Old general-purpose DOM and dialog UI libraries. Upgrade or remove with the UI rebuild; review their licenses and notices. |
| `public/lib/socket.io-1.2.0.js` | Client Socket.IO is from the old 1.x line, while the server dependency is a later 1.x range. Pin compatible current client/server versions together. |
| `public/lib/WinJS.4.0/js/WinJS.min.js`, `public/lib/WinJS.4.0/css/ui-dark.css`, `public/lib/WinJS.4.0/css/ui-light.css`, `public/lib/WinJS.4.0/fonts/Symbols.ttf` | Legacy UI framework assets; the current app uses `WinJS.UI.processAll()` but otherwise relies heavily on jQuery. Determine whether this dependency can be removed. |
| `public/lib/images/ui-icons_444444_256x240.png`, `ui-icons_555555_256x240.png`, `ui-icons_777620_256x240.png`, `ui-icons_777777_256x240.png`, `ui-icons_cc0000_256x240.png`, `ui-icons_ffffff_256x240.png` | jQuery UI sprite variants, likely not needed after replacing the dialog/UI layer. |

### Game and branding images

| Files | Feedback |
|---|---|
| `public/img/black.png`, `public/img/white.png` | Turn-indicator images. Keep only if the redesigned turn indicator uses them and rights/accessibility needs are met. |
| `public/img/chesslogo.jpg`, `public/img/dc.jpg` | Chess image and Clausewitz portrait used for branding/login. Verify source, attribution, and permission to reuse; the repository license may not cover these works. |
| `public/img/chesspieces/wikipedia/bB.png`, `bK.png`, `bN.png`, `bP.png`, `bQ.png`, `bR.png`, `wB.png`, `wK.png`, `wN.png`, `wP.png`, `wQ.png`, `wR.png` | Twelve piece sprites (six pieces per color), referenced by the board renderer. Check the original image attribution/license and retain required notices. |

## 4. Highest-priority findings before implementation

1. **Rules are implemented in untrusted clients.** Each browser holds the full board and opponent setup; board visibility is a visual filter, not a security boundary. Server broadcasts are global and contain full move/state payloads. A rebuild must compute and send each player only their permitted view.
2. **The guide and executable behavior conflict.** The guide prohibits castling, but chess.js includes castling and the initial FEN carries castling rights. The dual-King Capture guide says unlimited play, but the client engine maps `"Inf"` to 300. These are acceptance-test decisions, not details to silently inherit.
3. **No reliable recovery or persistence of active games.** Mongo receives loosely organized event records, but active games/users live only in memory. Define the required resume/reconnect behavior and store canonical state and move history if needed.
4. **Runtime and operations are obsolete.** Node 6 floor, old Express/Socket.IO/MongoDB APIs, lockfile v1, hard-coded credentials, and MongoDB 4.0 paths need replacing. Current deployment should not inherit the database README's insecure setup.
5. **No automated tests exist.** Establish rule examples and tests before replacing the custom logic. Particular edge cases: hidden blockers/captures, fog/jamming tie, back-rank pawns, pass, check counting, tied scores, customized setups, reconnection, and the dual-King condition.
6. **Access and input safety need redesign.** Login is not authentication; server actions lack strong identity/authorization checks; chat/status/name rendering includes HTML interpolation; events are broadcast across games. Treat this as a trusted local prototype only until those issues are addressed.
7. **Rights review is a prerequisite for redistribution.** Root BSD-3-Clause terms coexist with guide-specific legal notices and third-party UI/board/chess/image materials. Preserve notices and verify that the intended rebuild and asset use are authorized.

## 5. Rebuild master plan: three stages

The stages are cumulative levels of completion. Stage 1 creates a trusted, playable baseline; Stage 2 makes it a robust multiplayer product; Stage 3 adds optional advanced capabilities and deployment polish. Each stage should be accepted before expanding into the next.

### Confirmed direction (from the project owner)

- Host the playable website on **Vercel**, with a **Render** realtime server and **MongoDB Atlas** persistence. GitHub Pages was considered but is not suitable for this multiplayer server.
- Use the companion guide as the initial rules baseline; resolve code/document mismatches in favor of the guide, then conduct a post-build review before changing the game design.
- The first online release is **guest-first**; registered accounts and email/password recovery are deferred.
- Include these player-facing capabilities in Stage 1: online two-player play, guest names, chat, saved games/reconnect, dashboard, spectating, and replay.
- Recommend a supported TypeScript stack rather than preserving the legacy stack.
- Plan for two concurrent players initially (assumed to mean one active two-player match; confirm if you mean two simultaneous matches).
- The owner reports this is a fork and confirms authority to reuse/modify the project materials. Keep all applicable original and third-party notices and verify any item-specific requirements before redistribution.
- “Credits” means Copilot credits, but the owner will confirm the plan/model. Therefore the credit range below remains provisional and is not a billing quote.

**Selected stack:** TypeScript + React/Vite for the browser UI; Node.js + Socket.IO for authoritative realtime play; MongoDB Atlas for persisted sessions, games, and chat; Vercel for the web frontend; and Render for the game server. Local development uses a local MongoDB instance. See [`HOSTING.md`](./HOSTING.md) for deployment settings.

**Guide-first rule defaults for acceptance tests:** disable castling; count a turn as one move by each side, with the turn limit applying after Black's move; preserve the guide's no-checkmate/no-draw termination and actual King capture; in the dual-King-Capture case use no ordinary turn cap and finish on a King capture (do not copy the finite 300-move workaround); retain the guide's pawn setup and promotion rules. The post-build review may change these only as an explicit rules revision.

### Stage 1 — Rules foundation and playable online MVP

**Goal:** A modern, reliable implementation of the guide-first variant and all current player-facing features, usable both on a LAN and in a hosted deployment.

**Work**

- Confirm a versioned rules specification from the guide and resolve open rule conflicts (see questions below).
- Establish a supported runtime, build/test scripts, source layout, API/event contracts, logging, and environment-based configuration.
- Implement a deterministic, independently testable game domain: custom setup and budgets; legal moves; fog/jamming and threat visibility; friction; pass; turns; scoring; victory comparison; resignation; and game lifecycle.
- Put authoritative game state on the server. Validate player identity, game membership, whose turn it is, move legality, configuration bounds, and state transitions on every action. Use per-game rooms and player-specific state/view messages.
- Build responsive guest entry, lobby, invitations, setup, game board, status, scoring, chat, and end-of-game screens. Registered accounts are deferred.
- Add durable game records, reconnect/resume, dashboard, authorized read-only spectating, and replay from the same authoritative move history.
- Provide repeatable LAN and hosted deployment configurations. Start with a two-player match target; confirm whether the concurrency target also includes additional matches or spectators.
- Add unit tests for each rule and integration tests for a complete two-browser match; include regression tests for every guide/code discrepancy.

**Acceptance checks**

- A legal match can be completed in two independent browsers without relying on client-supplied board state; the guest entry path works. Registered accounts are not part of this release.
- No opponent piece or victory condition is sent to a player unless the rules say it is visible.
- Restart/reconnect, dashboard, spectating, and replay behavior match the persisted canonical match history, with no silent game corruption.
- Rule tests pass for each agreed edge case; accessibility and basic mobile layout are checked.

**Estimated agent work units:** 35–55 focused implementation/review/test chunks. The expanded Stage 1 feature selection makes this larger than a rules-only MVP.

### Current implementation checkpoint

The `rebuild/hosted-mvp` branch contains the shared rules package and focused rule tests, a Socket.IO/MongoDB server, a Vite/React browser client, and Render/Vercel setup documentation. The 12 rules tests, full TypeScript check, production web build, and dependency audit pass. A local MongoDB integration smoke test covered invites, setup, moves, private views, chat, spectating, replay, and game recovery after a server restart. This is not yet a production deployment: the owner must privately configure Atlas, Render, and Vercel values and perform a hosted two-browser acceptance test. Per-piece admin tuning and registered accounts remain deferred.

### Stage 2 — Full multiplayer operations and usability

**Goal:** Make the MVP dependable for real groups, classroom use, and multiple concurrent games.

**Work**

- Add secure account/session options if required, moderation/reporting controls if chat is public, rate limits, input validation, and privacy-conscious retention.
- Make invitation, cancellation, disconnect, reconnect, resignation, and game cleanup explicit state transitions with user-visible errors.
- Improve configuration UX (presets, validation, rule explanation, shared/local setting labels) and provide setup previews.
- Upgrade the dashboard with search/filter, game lifecycle status, safe read-only views, and optional controlled spectating.
- Add move history and replay from authoritative stored events; provide export/clipboard if needed.
- Add structured server logs, operational health checks, backup/restore guidance, deployment automation, and database migration/versioning.
- Run usability/balance sessions and document which defaults or friction behavior are being changed from the 2019 design.

**Acceptance checks**

- Concurrent games cannot receive each other's private game events.
- A disconnected player can either resume or receives the explicitly agreed terminal result; observers cannot act as players.
- Dashboard, history, and replay reproduce the same canonical game state.
- A documented deployment can be repeated from a clean environment with secrets supplied out-of-band.

**Estimated agent work units:** 20–35 focused implementation/review/test chunks.

### Stage 3 — Advanced features and production readiness

**Goal:** Add only the expanded capabilities that stakeholders choose, then prepare for sustained use.

**Candidate work (scope by choice)**

- Chess clock or timed turns, with clearly specified time-based outcomes.
- Optional AI/opponent or analysis integration; do not assume ordinary chess engines understand fog, friction, hidden victory goals, or custom rules.
- Expanded vision/jamming models, delayed/perturbed orders, and friction variants, each with deterministic tests and balance controls.
- Analytics and experiment support with consent, anonymization, export, and reproducible configuration.
- Spectator annotations, game playback/analysis, tournament/group modes, and localization.
- Production hardening: accessibility audit, browser/device matrix, performance/load testing, dependency/license review, backups, monitoring, incident procedures, and release checklist.

**Acceptance checks**

- Each optional feature has a written rules/data contract, tests, and an owner; no feature changes a core rule implicitly.
- Operational readiness is demonstrated against the agreed hosting environment and expected concurrency.
- Legal notices, third-party notices, privacy and data-retention policies, and player-facing rules are complete.

**Estimated agent work units:** 20–40 focused chunks for a selected subset; implementing every candidate would expand this substantially.

## 6. What I need from you

To turn this blueprint into a concrete build backlog, please provide:

- The target: local/offline LAN, public hosted web app, or both; expected number of concurrent players/games.
- Whether to preserve the PDF rules exactly or deliberately rebalance/improve friction and other rough edges.
- The required Stage 1 feature set (e.g. just multiplayer core, or also accounts, persistent resume, chat, dashboard).
- Your preferred technology constraints, if any; otherwise I can propose a supported TypeScript web stack.
- Confirmation that you are authorized to reuse/modify the repository's code, PDF, branding, and third-party assets for the intended distribution. Do not send passwords, API keys, or database credentials here.
- What you mean by “credits” (Copilot premium requests, API tokens, a budget/currency, or something else) and which model/plan you expect to use.

## 7. Cost estimate and limits

The repository does not specify a credit system, model, subscription, request multiplier, or budget, so an exact billable “credit” total cannot be calculated from these files. The ranges above are **planning units**, not official Copilot pricing. With the expanded Stage 1 scope you selected, plan for roughly **75–130 substantial AI-assisted implementation/review/test chunks** if Stage 3 is limited to selected features. The range can rise materially if you choose complex AI, timed play, experiments/analytics, or broad production operations.

For comparison, Stage 1 alone is roughly **35–55** chunks. We should measure actual usage during Stage 1 and refine the estimate before committing to Stages 2–3, then map work to the Copilot plan/model multipliers you confirm. Your infrastructure, hosting, database, domain, and any paid services are separate from AI credits.

## 8. Suggested next decision

The deployment target, guide-first rule direction, Stage 1 feature set, and recommended technology direction are now recorded above. Begin Stage 1 by writing executable rule tests and building the authoritative game engine before replacing the UI. Use the guide-first defaults as the initial implementation contract, then hold the requested post-build review before changing game design. Remaining planning details are the precise concurrency interpretation and the Copilot plan/model needed to translate work units into billable credits.
