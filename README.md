# Mission Control

A Paseo plugin for supervising many coding agents in parallel across hosts. Plugin id `mission-control`.

Status: P0 in progress. Built: Live tab (Kanban board and agent tree), Needs you, watchdog, sidebar footer entry, settings screen,
turn summary card and quick reply pills. P1: task queue, review inbox, saved prompts (`/p`),
branch row badges, and test and edit cards. P2: overnight report and queue plans (spec folders with
dependencies). Added outside the PRD's first list: collision radar and
the Office tab.

Compact explore rows are not built as a plugin feature: Paseo 0.17.4 already folds runs of tool calls
into one expandable row (Settings → Chat → Chat display: "Collapse tool calls" or "Collapse turns").
A plugin timeline transformer sees one call at a time, so it could not fold a run, and replacing calls
with plugin rows would break Paseo's own folding.

## Specs only (default)

Since 2026-12-10 Mission Control opens on the Specs tab alone: spec-driven development is the focus.
The Live, Office, Queue and Review tabs, the sidebar's "need you" badge and the Watchdog and Queue
settings pages are hidden, and the server pauses the watchdog (hooks and timer), queue dispatcher
(no task starts, no unattended stop), Review inbox and collision radar hooks, and Office's live
follow. Hooks stay registered and return at once. Specs and the chat add-ons (summary card, test and
edit cards, reply pills, `/p`, branch badges) keep running. Tasks already running keep their state;
agents that finish while paused don't get a Review inbox item. To bring everything back, open Settings → Plugins → Mission Control → Layout and turn off
"Specs only" (`shared/layout.ts`, host-scoped, saved per host).

## Layout

| Path | Runs in | Purpose |
| --- | --- | --- |
| `index.server.ts` | Daemon subprocess | Server entry. Owns all state and logic. |
| `server/paseo/adapter.ts` | Daemon subprocess | The one module that calls Paseo: hooks, settings, RPC handlers, SDK. |
| `server/log.ts` | Daemon subprocess | Plugin log (`paseo plugin logs mission-control`). |
| `server/paths.ts` | Daemon subprocess | Resolves `$PASEO_HOME/mission-control/` for state. |
| `server/watchdog/` | Daemon subprocess | Turn analysis, counting rules, read-only git check, hook wiring. |
| `server/needs/` | Daemon subprocess | Needs you items and the card actions (RPC handlers). |
| `server/live/` | Daemon subprocess | Agent registry, lanes, host directories, the snapshot feed. |
| `server/specs/` | Daemon subprocess | Specs tab: reads and watches each project's `docs/specs`, links `after:`, reads the spec's contract, design, `docs/KNOWN-GAPS.md` and `docs/CHANGELOG.md`, writes only on click. |
| `server/queue/` | Daemon subprocess | Task queue, slot rules, dispatcher, unattended stop, Add task catalog, plans (spec folders with dependencies). |
| `server/report/` | Daemon subprocess | Overnight report: window and per-run rules, built from stored state only. |
| `server/inbox/` | Daemon subprocess | Review inbox: read-only git review, one file's diff on click, commit/push/`gh pr create` on click. |
| `server/office/` | Daemon subprocess | Office tab: follows working agents' live timelines for the now line and in-agent subagents. |
| `server/radar/` | Daemon subprocess | Collision radar: compares agents' turn snapshots per repo, read-only git. |
| `server/chat/` | Daemon subprocess | Turn summaries: git snapshots per turn, checks read from the agent's own commands. |
| `server/state/store.ts` | Daemon subprocess | `$PASEO_HOME/mission-control/state.json`, temp file then rename. |
| `test/` | Node (vitest) | Unit tests for the pure parts. Not shipped. |
| `scripts/verify-summaries.mjs` | Your shell | Phase gate 2: runs 20 real turns in a scratch repo and compares each summary with git. Not shipped. |
| `index.client.tsx`, `client/` | Paseo app | Renders and calls RPCs only. |
| `shared/` | Both | `defineRpc` / `defineSubscription` contracts and plain values. |

## Develop

```bash
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"        # first time, from this folder
paseo plugin reload mission-control  # after each change
paseo plugin logs mission-control
```

Built against Paseo 0.20.3 and still runs on 0.17.4 (`requirements.paseo` is `>=0.17.4 <0.21.0`). It uses no API that is new in 0.19 or 0.20. The Specs tab chat asks Paseo to queue a message behind a running turn (`activeTurnBehavior: "queue"`), which needs Paseo 0.18.2; this was not checked on 0.17 hosts. Check each new Paseo minor release before widening the range.

## Chat features

**Turn summary card.** On `agent.turn.before` the server snapshots the agent's worktree with
`git add -A` into a temporary index and `git write-tree`; on `agent.turn.after` it snapshots again and
lists `git diff --numstat` between the two trees. So the list is exactly what changed in the turn,
including untracked files and commits the agent made, and excluding files `.gitignore` leaves out.
The repo's own index and branches are never changed. `git add` does write loose objects into
`.git/objects`; nothing references them and `git gc` removes them later. Checks are the agent's own
shell calls that start with a pattern from Settings → Chat; the plugin never runs one.

Known limits on Paseo 0.17.4: cards appended with `timeline.append` are dropped when the daemon
restarts (re-appending would put them at the end and stretch Paseo's "Worked for" time, so they are
not restored; the copy stays in `state.json`). Timeline renderers cannot open Paseo's Changes panel,
so the card has no View changes button. Quick replies are per host, not per device, because the client
entry cannot read device settings.

**Quick reply pills.** One pill per reply above every agent's composer. A pill inserts its text and
focuses the composer; it never sends. Edit the list in Settings → Plugins → Mission Control → Chat.

**Saved prompts.** A Prompts pill above every agent's composer opens a menu of saved prompts, and
`/p <name>` in the composer does the same (`/p rev` works when only one name starts with it). Both fill
`{branch}`, `{workspace}` and `{agent}` and put the prompt in the composer; neither sends it. Paseo
clears `/p …` from the composer before the plugin runs, so an unknown name shows a toast and leaves
the composer empty. Defaults: review, tdd, bugfix, docs. Edit them in Settings → Plugins → Mission
Control → Chat, one prompt per `/name` line followed by its text. Per host, like quick replies.

**Test and edit cards.** A client timeline transformer replaces a finished shell call that runs a
check command (the Check commands patterns) with a test card: the command, a Passed or Failed pill,
counts and duration, and only the failing tests with their first error line, with Show full output
(the last 32,000 characters). It reads vitest, jest, pytest, go test, cargo test, node:test (TAP and
spec) and mocha's counts (`shared/test-output.ts`). A finished Edit or Write becomes an edit card: the
path relative to the agent's folder, lines added and removed, and the first 6 diff lines with Show all
lines. The diff comes from the edit tool's own unified diff or old and new strings; the plugin never
reads the file or runs a check. Output it can't read, running calls and failed edits keep Paseo's
own row. The cards are built on render, so unlike the turn summary card they survive a daemon
restart. With Paseo's Chat display set to "Collapse turns", a folded turn's line ("Read 2 files")
doesn't count calls that became cards, and a turn whose only calls became cards doesn't fold; turn
either card off under Settings → Plugins → Mission Control → Chat if you prefer Paseo's fold counts.
A settings change applies to rows rendered after it; reopen a chat to redo the rows already shown.

**Branch row badges.** A workspace row in Paseo's sidebar gets a short badge while an agent in it has
an open Needs you card: approve, question, stuck, over 45m (the watchdog's time limit) or overlap, with a count
when several agents share one. Rows with nothing open get no badge. Hide them from the sidebar's Show
menu ("Mission Control: Needs you"). Badges cover this host only, like Needs you.

## Live board

The Live tab opens on a board with one column per stage: Queued, Working, Needs you, Review,
Pull request and Done today. Each agent or task sits in exactly one column. A toggle at the top
right switches back to the agent tree with activity lanes.

- Needs you cards carry their action: Allow once / Deny for a permission, Answer in chat for a
  question, Retry / Mark done for a held queue step. Nothing is approved without a click.
- Working cards show 30 one-minute bars of tool calls (edits and repeated errors marked by shape),
  counted in memory from the timelines the Office tab already follows. No new files or processes.
- Review cards show the check result and one block per changed file; a click opens that item in
  the Review inbox. Pull request cards show CI and review state from `gh`.
- Project tags filter the board. At 360 px the board shows one column at a time, picked from a
  strip of shape chips, starting with the first busy column.

The board is built by `client/board-model.ts` (pure, tested in `test/live-board.test.ts`) from the
three snapshots the client already receives: live, queue and inbox.

## Office tab

A visual view of who is working on what. Each top-level agent is a **supervisor** with a room. The
agents it hands work to sit at **desks** in that room: Paseo subagents (agents started by another
agent, at any depth) and in-agent subagents the provider runs inside it (Claude's Task tool, tagged
"In-agent · Explore" and named by their task). Each desk shows what it was asked, what it is doing right now ("Read part5.ts",
"Running npm test"), and its state as an icon, a word and a pose: Working, Waiting on you, Stuck,
Done. A new handoff slides a desk in and puts a "Handed to …" slip on the supervisor's desk for a
minute. With the system's reduced motion setting on, nothing moves. Finished desks fold into
"N finished" after 10 minutes. A head count at the top shows how many are waiting on you, stuck,
working and done. Rooms where nobody is working or waiting fold into one line each under "Quiet
rooms"; tap one to unfold it. Tapping a desk opens that agent's chat (an in-agent subagent opens its
supervisor's). Approvals stay in Needs you on the Live tab: a waiting desk has an "Answer in Needs
you" button that switches to it. On a phone, desks stack one per row and the head count shows only
the states someone is in.

How: the server follows the live timeline of each working agent on this host
(`agents.ref(id).timeline.subscribe`, one feed per working agent, released a minute after it goes
idle; on start and after a reconnect it reads the current turn with `timeline.refetch` to catch up;
an agent that was already idle when the plugin started has its last turn read once, so its finished
helpers stay in the room) and adds the now line and in-agent subagents to the Live snapshot. The client renders that
snapshot; it never polls.

Limits (Paseo 0.17.4): an in-agent subagent shows its task and state but not its own step-by-step
actions, because Paseo sends those on a separate channel plugins can't read. Agents on other hosts
get rooms and desks from their directory, but their now line only updates when a turn ends.

## Collision radar

Needs you shows a **Collision** card when two agents on this host, in different worktrees of the same
repo, have edited the same or adjacent lines of a file: what git would report as a merge conflict.
The card names the other agent and its branch, and lists the files with line ranges and, when git
finds one, the enclosing function ("app.js lines 4–5 in function greet(name)"). Both agents'
workspace rows get an "overlap" badge. The card closes by itself when a later turn shows the overlap
is gone, or when either agent is archived. Send a hint sends your text as that agent's next prompt;
Dismiss keeps the pair quiet until the overlap reaches a file the card didn't list. It never pauses,
stops, merges or sends anything on its own.

How: the turn summary already snapshots each worktree as a git tree before and after every turn. The
radar keeps each agent's tree from the start of the first turn Mission Control saw and its latest
tree, and after each turn compares that agent with the others whose worktrees share the repo's git
directory, using read-only `git diff --name-only`, `git ls-tree` and `git diff -U0` on those stored
trees. It runs even with the summary card turned off (only the card is hidden).

Settings → Plugins → Mission Control → Watchdog → Collision radar: **Same lines** (default), **Same
file** (any file both changed), or **Off**.

Limits: this host only (hooks don't cross hosts, so an agent on another host is never compared).
Edits made before Mission Control saw an agent's first turn are not counted. When two agents started
from different versions of a file, ranges are measured from the first agent's version, so the radar
can over-report. If one agent merges the other's branch into its own and keeps editing, the merged
lines can show as an overlap until the other agent is archived.

## Review loop

The Review tab is where finished work waits for you, with the diff at the centre. It is one list
for this host, oldest first; each item carries a tag with its project's name.

1. **Ready gate.** An agent that ends a turn with changes in its worktree is listed under **Ready
   for review** when every check it ran in that turn passed. If a check failed, or it ran none, it
   goes under **Not ready yet** with the reason and a one-click fix (**Send back the failure** or
   **Ask it to test**). The fix fills in the note; sending is still your click. A turn that ends with
   a question, or an agent waiting on a permission, stays in Needs you. The tab count is the Ready
   count. The plugin runs no checks of its own.
2. **Review.** Open an item for a file list with viewed ticks and a progress ring, and the selected
   file's diff with line numbers. Click a line to leave a comment. On a desk: `j` / `k` next and
   previous file, `v` mark viewed (and jump to the next unviewed file). Viewed marks and comments are
   saved with the item; a file that changes after you viewed it shows unviewed again.
3. **Decide.** **Approve & open PR** shows Commit → Push → Open PR and runs from a second click.
   **Request changes** turns your comments (file:line, the quoted line, your note) into the agent's
   next prompt, with a preview. Both remember the worktree as you saw it (a snapshot tree, like the
   turn summary's).
4. **Round 2.** When the agent finishes again, the item comes back marked Round 2 and opens on
   **Since review**: only the files that changed after you sent it back, diffed against what you saw
   (**All changes** shows the whole branch again). Your earlier comments sit above their file's
   diff; mark each **Addressed**. Ones you leave open go back with the next Request changes, under
   "Still open from my last review".
5. **Opened PRs.** A PR opened here is followed with `gh pr view` (read-only: when the tab opens and
   every 3 minutes while one is open) until it is merged or closed, then kept for a day: checks
   running, passed or failed, review approved or changes requested, merged. When CI fails, **Send
   failure to agent** fills in a note naming the failed checks; sending it is a click. The × stops
   following a PR.

On a phone the list shows the same lanes; the detail keeps the file list and Open PR / Send back.

## Specs tab

The Specs tab is the spec explorer: every git project on this host, its `docs/specs` (or `specs`)
folder, one row per `.md` file (README.md skipped, at most 200, 64 KB each read).

- **Status** is `status:` in the front matter, in lifecycle order: `draft`, `ready`, `implementing`,
  `review`, `done`, `superseded` (`wip`, `in progress`, `in review`, `shipped`, `superseeded`,
  `obsolete` and a few others are read as those). No status means ready. `superseded_by: SPEC-1203`
  links the replacement. While a task queued from a draft or ready spec runs, the spec shows as
  Implementing (Review once it is in review or a PR, Done once merged) with that stage; the file is
  not touched for that. Specs stay in number order; a module whose specs are all finished folds under "N finished".
- **Names**: `NN-slug.md`, or `SPEC-AANN-slug.md` where AA is the module and NN the number in it
  (`SPEC-1102-feature-flags.md`: module 11, spec 02). Prefixed folders group rows by module with a
  progress bar.
- **Stories** are the `###` headings under a `## User stories` (or `## Stories`) heading, else the
  list items there. "Story 2:" and "US-2 –" prefixes are dropped. No section: one agent does it all.
- **Links** use the Queue's plan rule: `after: 03, 05` (or `SPEC-1102`, or a file name), `after: none`,
  else the spec before it (in the same module, for SPEC-AANN names). New specs are added as files
  in your editor; the tab picks them up.
  The reader lists Waits for and Unblocks; the map view draws each project as chains.
- **Problems** get a triangle: an `after:` that names no spec, a cycle, two specs with one number,
  an unknown status word.
- **Writes, only on click** (unsandboxed, flagged here on purpose): the status buttons rewrite the
  `status:` line; Edit → Save writes the text unless the file changed on disk since you opened it.
  Each write is a temp file in the same folder, then a rename, inside the
  project only (symlinks checked). Nothing is committed: you commit.

Test on a real daemon: register a project with `paseo project create <path>`, put a few specs in
`<path>/docs/specs`, open Mission Control → Specs. Edit a file in your editor and the row updates
(fs.watch). Click Draft and check `git diff` shows only the `status:` line.

### Spec parts: stories, acceptance, contract, design, known gaps, changelog

The spec's head is one title row (id, title, project tag), a stage line (Draft, Review, Approved,
Building, Done; press it to change the status), and one filled button for the next thing only you
can do: See proposed changes, Answer N questions, Decide N gaps, Review spec (draft) or Approve
(review). Open questions, Review spec, the Refactor asks and Edit the file sit in the ⋯ menu.

Under it, one "N to settle" ribbon lists what is left, each as a chip that jumps to where it is
fixed: open questions and undecided gaps (diamond: your choice), and a contract changed after
approval, a story with no acceptance, a criterion that serves no story, or a UI block not drawn
(triangle: something to fix). "Ask spec agent to fix" sends the Refactor gaps request. Then slim
tabs: Spec and the six parts, each with a count and at most one of those shapes. On a narrow pane
only the open tab keeps its word.

On a desk the chat folds to a strip of agent buttons at the right edge, each with a status dot and
a count when it has a proposal or a permission for you. Press one to open the chat; a new
proposal or permission opens it on its own, and the × folds it again.

- **Stories**: a trace read left to right: each story, then the criteria that prove it, the
  contract calls it makes and how it looks (UI blocks, dashed when not drawn). A gap on a criterion
  marks its chip; a gap on a story or requirement sits under the story. Acceptance lines that serve
  no story sit in a "No story" row.
- **Contract**: the file in `contract:`. OpenAPI (YAML or JSON) paths, or `POST /labels` lines in a
  Markdown contract, each with the spec ids that name it (FR/AC/US text, or ids next to the call in
  the contract). A call no story uses is dashed. When git shows commits to the contract after the
  approval day (or uncommitted edits), a banner offers "Update spec to match", which asks the spec
  agent. Mission Control never edits the contract.
- **Design**: the files in `design:`. Images and HTML mockups render inline (HtmlFrame, sandboxed);
  `ui-01` in a file name (or a UI block naming the file) ties it to that block. UI blocks with no
  file show "No mockup yet".
- **Known gaps**: `docs/KNOWN-GAPS.md`, one per project. Each `### SPEC-AANN AC-03: title` entry
  with Spec says, Code does (`file:line` opens in Paseo), Found by and Decision. A Fix later /
  Owner decides / Accept switch on each row rewrites only that gap's Decision line (`accepted by owner YYYY-MM-DD`,
  `fix later`, `owner to decide`), refused if the file changed since you opened it.
- **Changelog**: `docs/CHANGELOG.md`, one per project, newest first. Each
  `## YYYY-MM-DD — SPEC-AANN[, SPEC-AANN]: summary` entry with Affected, Before → after, Why and
  Decided by. Accepting a spec agent proposal adds an entry at the top: the agent writes a
  ```` ```changelog ```` block (summary, Affected, Before → after, Why) and Mission Control adds the
  date and `Decided by: spec agent, accepted by <git config user.name>`.
- File links open in Paseo's file tab (Paseo 0.19+ with a workspace on the project folder);
  otherwise the path is shown as text. Reads stay inside the project; git runs read-only
  (`config user.name`, `log`, `status --porcelain`) with a 5 s timeout.

Test on a real daemon: add `docs/KNOWN-GAPS.md` and `docs/CHANGELOG.md` in the formats above, a
`contract:` and `design:` in a spec, commit a change to the contract dated after `approved_by`,
open the spec and its tiles. Click Accept on a gap and check `git diff` shows only its Decision
line. Accept a spec agent proposal and check the new CHANGELOG.md entry.

## Queue plans

Queue a plan (Queue tab) queues a folder of spec files as tasks with dependencies, for example
`specs/01-*.md` to `specs/10-*.md`.

- **Import.** Each `.md` file in the folder is one step, ordered by spec number, else by file name (`README.md` is
  skipped, at most 50). The step label is the leading number (`03`), else the file name. The title
  comes from front matter `title:`, else the first heading. The preview reads the folder and queues
  nothing.
- **Dependencies.** Without front matter a spec waits for the one before it. `after: 01, 02` (labels,
  numbers, file names or stems) or `after: none` overrides that. Unknown references, duplicate labels
  and cycles block the plan with a message.
- **Prompt.** "Implement the spec in `specs/03-x.md`…", plus "commit your work on this branch, do not
  push or open a PR". When the file isn't committed as it is on disk at the base branch (checked with
  `git rev-parse` and `git hash-object`), its text, up to 15 000 characters, goes into the prompt.
- **Start rule.** A step is Ready when every step it waits for finished cleanly. Cleanly means the
  step's agent is idle, its last turn summary has no failed checks and no question, and its worktree
  has no uncommitted changes. Mark done overrides all of that. Without a summary (card and radar both
  off) it goes ahead 2 minutes after the step finished. Ready steps still wait for a free slot.
- **Stacking.** A step branches off the branch of the last step it lists, so its Review inbox diff
  and PR are against that branch. With several parents the preview warns that only the last one's
  code is on the branch.
- **Failure.** A failed, stopped or unclean step needs you (Held), and every step that waits on it is
  Blocked. Others keep running. A Held card in Needs you (row badge "held") says how many steps it holds, with
  Retry (a new worktree), Mark done (go ahead from its branch as it is) and Open chat. Fixing it in the
  chat also works: when its next turn ends clean and committed, the card closes and the next step starts.
- **History.** Finished steps that a queued step still waits on are kept past 24 hours.
- **Board.** On a desk the Queue tab is three panes: a project rail (this host's projects and free
  slots, other hosts listed to switch to), the main view (All projects with a Needs you strip and one
  strip per plan, or one project with each plan as a metro map), and a side panel (the selected step,
  or slots and Up next). Every status has its own shape and label. Compact layouts turn the rail into
  chips and open a step as a sheet. The drawings are inline SVG drawn by Paseo's `Icon`
  (`client/queue-art.ts`); no SVG library is imported.

Touches files and processes, read only: lists and reads `.md` files in the folder you give, which must
resolve inside the project (symlinks included), and runs `git rev-parse`, `git hash-object` and
`git status` in the project and in finished steps' worktrees.

## Overnight report

A card at the top of the Queue tab lists the queue runs of the overnight window (Settings, Queue;
default 22:00 to 07:00 in the host's local time). In the morning it shows last night; during the
night it shows tonight so far. Each run has its outcome line, what changed, the last result of each
check the agent ran itself, and what it needs from you: an open permission, question, stuck or over
time card, its Review inbox item, or a look at a failed or stopped run. Runs that need you come
first. Review switches to the Review inbox; Open chat opens the agent.

It is built from what Mission Control already stores (queue tasks, Review inbox items, Needs you
cards and turn summaries); it runs no commands. "What changed" is the branch against its base when
the run is in the Review inbox, otherwise the run's turn summaries (turns with no changes are stored
too, with no card, so "No file changes" comes from git). Finished runs stay in the report for 24 h,
or until you clear them from the queue list. Run start and end times show in the viewing device's
clock; the window label is the host's.
