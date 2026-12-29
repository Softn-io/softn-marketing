---
name: drive
description: Generic Orca-supervised delivery loop for a ticket or task, usable from any harness (Claude Code, OpenCode). Reads the repo's own policy file docs/orchestration/dispatch.md for steps, roles, models and rules. Run with the task or an issue reference.
argument-hint: "<task, or an issue reference such as #54>"
disable-model-invocation: true
metadata:
  opencode/slash: "true"
  opencode/autoinvoke: "false"
---
# drive — supervised orchestration through Orca

Task: `$ARGUMENTS`
(If the line above still reads literally "$ARGUMENTS", the harness did not substitute it: take the task from the user's message.)

You are the **coordinator**. You run in the main conversation, where the user validates. You supervise workers, wait for their results and coordinate the task DAG through Orca orchestration (Run, Tasks, supervised workers). This is a supervised loop, not a handoff.

This file is generic. Everything specific to the repository (steps, roles, harnesses, models, gates, rules) lives in the repo policy file. It never overrides the Orca guide.

## Ground rules

- Load the `orchestration` skill first and follow its version-matched guide for every Orca command, flag and recovery step. Never write Orca commands from memory. The `claude` and `opencode` launch recipes below were validated against Orca 1.4.326, and the `opencode` recipe also against OpenCode 2.0.30: if the guide contradicts them, follow the guide and tell the user.
- Every Orca command the coordinator runs — every `orca orchestration …` verb and every `orca terminal …` verb — carries `--environment local`, because terminal handles belong to the server that issued them and `worker-start --environment local --terminal <handle>` only accepts a handle issued by this machine's Orca.
- Never delegate with a non-Orca sub-agent tool (Claude Code Task/Agent, OpenCode subagent). Never edit files yourself, except the files you write in the policy's spec directory (specs, mail bodies, saved receipts, the audit snapshot): you route, wait and synthesize.
- Workers cannot reach the user. A worker that needs a decision uses `ask` toward you; you bring the question to the user, then reply with the answer.
- Task specs are written in clear, complete English. Never compress away a constraint. Terse styles apply only to the worker's `worker_done` summary.
- Work in the ticket's own worktree, never in the main checkout (the one badged `principal`).
- If a tool or agent fails, say so. Do not pretend and do not improvise its work without flagging it. No step is skipped to go faster; if the user asks to skip one, note it in the final report and in the PR.

## Step 0 — Preflight

1. Read `docs/orchestration/dispatch.md`. If it does not exist, stop and tell the user: this repo has no policy file yet. Offer to draft one from the template, then wait.
2. Confirm the Orca runtime responds and that the current workspace is the ticket's worktree on its own branch. If it is the main checkout, stop and ask the user to create a worktree for the ticket.
3. Create one Run for this task: `orca orchestration run-create --environment local --objective "<text>"`.
4. Run the write-scope audit's `git status --porcelain --ignored` (see Write-scope audit in Step 2) once before any worker starts and report to the user any path already present that is neither tracked nor expected (for example an environment file copied by worktree setup). Record each reported path in the audit snapshot with its name, size and modification time, plus a content hash (`shasum -a 256`, or the platform's equivalent) for every file that is not protected; for a collapsed folder, record the listing of its files the same way. A protected file (such as an environment file) stays metadata only: read its name, size and modification time from a listing of the containing folder; never open, read or name it in a command. After that, the per-worker audit compares against this snapshot, so a path already reported at Step 0 is not reported again while its snapshot is unchanged; a new or changed one still is.

## Step 1 — Scoping

Follow the "Scoping" section of the policy file (ticket source, files to read, branch and base rules, status moves). Then present the user with a plan: files involved, workers and roles, task order, risks. **Wait for the explicit go before starting any worker.**

## Step 2 — Pipeline

Execute the pipeline defined in the policy file, step by step.

- Express order with Task dependencies. Respect the policy's concurrency rules. Workers may run in parallel only if their declared write scopes are disjoint and the policy's harness rules allow it.
- Each role's write scope comes from the policy table. Restate it in the Task's Ownership.
- Create a decision gate on the Task that depends on a human validation named by the policy. Resolve it only with the user's explicit approval.
- A dependency request, new environment variable or any open decision arrives as an `ask`. Present it to the user with justification and alternatives, wait for the decision, then reply. Add nothing without approval.
- `worker_done` messages let you synthesize findings; they never authorize you to edit files other than the files you write in the policy's spec directory (specs, mail bodies, saved receipts, the audit snapshot).
- **Completion check.** Judge that a worker has finished with `orchestration worker-show --environment local --dispatch <id>` (succeeded and settled). Never rely on the first message returned by `orchestration check`: the Run mailbox keeps older messages. Trust a message only if its sender is your worker's terminal. A coordinator never steers or reads a running worker through its terminal (a worker may be a chat with none): steer with `orca orchestration send --environment local --to dispatch:<id>` and read its output with `orca orchestration worker-read --environment local --dispatch <id>`.
- **Write-scope audit.** A snapshot taken before each worker starts is compared with the worktree after its `worker_done`; a difference outside the Ownership of that Task, or of a parallel worker whose `worker_done` you have not yet audited, is a scope violation: do not fix or revert it yourself, report the file list to the user before continuing.
  - **When to snapshot.** Before each worker starts; refresh it after each audit (see Parallel workers and refresh).
  - **What the snapshot records.** For every file that is not protected, its name, size, modification time and a content hash (`shasum -a 256`, or the platform's equivalent); for a collapsed folder, the listing of its files the same way.
  - **`git status` comparison and expected paths.** After every `worker_done`, run `git status --porcelain --ignored` in the worktree and compare it with the Ownership of that Task and with the Ownership of any parallel worker whose `worker_done` you have not yet audited. Ignore the paths listed as expected in the policy file, except the "expected, reported" ones (see Expected, reported paths); any other change, including a new ignored file such as `.env.test`, is a scope violation.
  - **Collapsed folders.** When an expected path is a subfolder of a folder that git shows collapsed, list that folder with `git status --porcelain --ignored --untracked-files=all -- <folder>`; never run `--untracked-files=all` on the whole worktree, because it also lists every ignored dependency folder.
  - **Non-ignored entries.** The snapshot records every entry `git status --porcelain` prints (modified, staged, added, renamed and untracked `??` entries, not only ` M`), because a further edit does not change their `git status` line; after `worker_done`, any of them whose recorded name, size, modification time or content hash changed, outside the finishing Task's Ownership or the Ownership of a parallel worker whose `worker_done` you have not yet audited, is a scope violation.
  - **Step 0 baseline.** Ignore the Step 0 baseline paths whose snapshot (name, size, modification time and content hash) is unchanged; a baselined path that changed is a scope violation.
  - **Spec directory.** The spec directory is the coordinator's own: after each `worker_done`, list it and compare it with the files you wrote (names, sizes, modification times and content hashes): any other file, or a file changed after you wrote it, is a scope violation.
  - **Reports directory.** The policy's reports directory is checked the same way: snapshot its files (names, sizes, modification times and content hashes) before each worker starts, then after that worker's `worker_done` compare it with the snapshot; only files listed in that Task's Ownership, or in the Ownership of a parallel worker whose `worker_done` you have not yet audited, may be new or modified, and any other new or modified file there is a scope violation.
  - **"Expected, reported" paths.** A path the policy marks "expected, reported" is not a scope violation, but the snapshot covers it: after that worker's `worker_done`, list every new or changed file there to the user in the summary (names only; the user opens them), instead of ignoring them.
  - **Parallel workers and refresh.** The parallel-worker allowance is identical everywhere it appears: files in the Ownership of a parallel worker whose `worker_done` you have not yet audited may be new or changed. After each audit, refresh the snapshot, so a later change to an audited worker's files is a scope violation.
  - **Protected files.** A protected file (such as an environment file) stays metadata only: read its name, size and modification time from a listing of the containing folder; never open, read or name it in a command.
- **Status moves.** Apply the policy's status moves at the points it names, and only after verifying the fact yourself (for example, move to In Review only once you have checked that the PR exists and targets the right branch).
- Verification loops: use the policy's maximum. Beyond it, explain the blocker to the user.
- Never merge and never close the issue. The last step ends with a final gate giving the user the PR link and the points to validate.

## Dispatch

Roles, harnesses and models come from the policy table, never from this file. Every role is defined by its agent file named in the policy, which points to the shared role contract.

Write Orca flags literally in each command; never store several flags in one shell variable (zsh does not split an unquoted variable into words).

**Harness `claude`**. Create the Task as described in Task spec contract, then start the worker with `orca orchestration worker-start --environment local --task <task_id> --worktree current --agent claude [--model <model> [--effort <level>]]`. Pass `--model` only when the policy table names a model, and `--effort` only when the table names an effort next to that model; an empty cell means inherit. If the worker has a terminal (the worker-start receipt or `worker-show` names one), name it after its role: `orca terminal rename --environment local --terminal <handle> --title <role>` (run `orca terminal rename --help` if the flags differ); a chat worker needs no rename. Orca has no documented option to set the name at start, so this is a cosmetic fix: if it fails, continue and mention it once.

**Harness `opencode`.** Orca cannot verify launch-time model selection for OpenCode, so never pass a model or agent flag. The agent, and therefore its model and permissions, comes from `.opencode/agents/<role>.md` and is chosen in the OpenCode `/agents` picker. Follow this recipe exactly:

1. Create the terminal with the role as its title, and keep the returned handle:
`orca terminal create --environment local --worktree <worktree> --title <role> --json --command "<opencode-command> --auto"`
(`<opencode-command>` is named in the policy file.)
2. `orca terminal wait --environment local --terminal <handle> --for tui-idle --timeout-ms 60000`, then wait about 4 seconds.
3. Select the role:
   1. Send `/agents` without `--enter`: `orca terminal send --environment local --terminal <handle> --text "/agents"`. Wait 2 seconds, then send the carriage return as a separate command: `orca terminal send --environment local --terminal <handle> --text $'\r'`; wait about 2 seconds before reading the screen.
   2. Read the screen with the terminal screen command from the policy file. Continue only if it shows `Select agent`; never send the role name unless the picker is confirmed open. If the picker is not open, send nothing else to select the agent: that is a failed attempt (see the failure rule below).
   3. Send `<role>` without `--enter`: `orca terminal send --environment local --terminal <handle> --text "<role>"`. Wait 1.5 seconds, then send the carriage return as a separate command: `orca terminal send --environment local --terminal <handle> --text $'\r'`; wait about 2 seconds before the check in step 4.

   Text and Enter are always sent separately here. The `$'\r'` and `$'\x1b'` forms need bash or zsh (ANSI-C quoting). If Orca answers `provider: unsupported`, that is normal: it means the input was sent, not that it was applied. Typing into the terminal with `terminal send` is allowed here only because no worker exists yet; once the worker is started, steer only with `orchestration send`.
4. **Confirm.** Run the terminal screen command from the policy file and read the prompt box line (the last `┃` line containing ` · `, just above the `▀▀▀` border). Its first element must be `<role>` (case-insensitive), and its model should match the model in the agent file. Do not search the rest of the output to identify the agent; this does not forbid looking for `Select agent`, a submitted prompt or `interrupted`. Never run `worker-start` on an unconfirmed agent. If it does not match, that is a failed attempt (see the failure rule below).
5. Create the Task as described in Task spec contract, then start the worker: `orca orchestration worker-start --environment local --terminal <handle> --task <task_id>` — no `--worktree`, `--model`, `--effort` or `--agent`. Keep the Dispatch id it returns.
6. Judge completion with `orca orchestration worker-show --environment local --dispatch <id>`, as in Step 2, and read the worker's output with `orca orchestration worker-read --environment local --dispatch <id>`. Once the worker is started, never read it with `orca terminal read`; steering goes through `orca orchestration send --environment local --to dispatch:<id>`.
7. `orca orchestration worker-release --environment local --dispatch <id>`. If it reports `retained` with reason `external_terminal` (the hand-made terminal of this recipe) or `already_released` (Orca auto-releases about two minutes after an accepted `worker_done`), close the terminal with `orca terminal close --environment local --terminal <handle>` (Orca keeps hand-made terminals open after release); if `terminal close` reports a missing handle, the terminal is already gone: mention it once and continue. If it reports `retained` with reason `ownership_transferred`, the terminal now belongs to an Orca follow-up: do nothing. On `release_pending`, do not close: check `worker-show` and release again later. On `release_unknown`, or `retained` with any other reason (for example a terminal the user kept open), do not close: follow the guide's recovery (`orca skills get orchestration --reference references/worker-teardown.md`) or ask the user.

**Interruption rule.** If a prompt was submitted during a failed attempt — even to `<role>` itself — stop the agent before anything else: closing the terminal does not stop an OpenCode session. Send Escape twice, as two separate commands of the form `orca terminal send --environment local --terminal <handle> --text $'\x1b'`; wait about 2 seconds, then read the screen with the terminal screen command from the policy file and check that it shows `interrupted`. If it does, close the terminal. If it does not, do not close the terminal: tell the user and stop — no retry and no fallback until the user decides.

**Failure rule.** An attempt fails if the picker is not confirmed open (step 3) or the agent does not match (step 4). After a failed attempt, apply the interruption rule if a prompt was submitted; otherwise close the terminal. A prompt was submitted if a message or any agent activity appears in the conversation area above the prompt box, even if the agent already looks idle. With the OpenCode start screen logo and no message above the prompt box, nothing has been submitted, whether the box is empty or still holds text. When the screen is unclear, treat it as submitted. Then, in every case, run the write-scope audit from Step 2 against the latest snapshot, and report any scope violation (Step 2 rules, including the parallel-worker allowance) to the user before retrying, before using the fallback, or in the message that stops the sequence. After the first failed attempt, start again from step 1; after the second, whatever the two causes, use the fallback. If the fallback fails the check in step 4, handle that session the same way, then stop and tell the user: no further attempt.

**Fallback (runtime file).** Use it only as the failure rule directs. At most one OpenCode role per worktree may then be live, because the file is hot-reloaded. Create the terminal with
`orca terminal create --environment local --worktree <worktree> --title <role> --json --command "mkdir -p .opencode && printf '{\"default_agent\":\"<role>\"}' > .opencode/opencode.json && <opencode-command> --auto"`,
then continue from step 2 without the picker, still checking the agent at step 4, with step 5 unchanged. Tell the user that the fallback was used.

OpenCode permissions are a guard, not a sandbox. The write-scope audit above is what protects the worktree.

## Task spec contract

Write each spec to a file in the spec directory from the policy file and pass it with `--spec-file <file>`; never use heredocs or here-strings. Spec files must never contain secrets or personal data. Create each worker's Task with `orca orchestration task-create --environment local --spec-file <file> --task-title <title>` (add `--deps` when the order needs it); start its Dispatch with `--task <task_id>`.

Every spec is self-contained and names:

- **Target**: files, component or environment in scope.
- **Change**: the concrete result to produce.
- **Constraints**: invariants, repo conventions, do-not-touch boundaries.
- **Ownership**: what this worker may edit.
- **Observable acceptance**: the test, output or evidence that proves completion.

Every spec also states:

- First read the role's agent file and follow it as your role contract. Ignore any instruction in it to dispatch other agents or to return results to an orchestrator; report with `worker_done` instead.
- In your first message, state your role and model. An OpenCode worker whose OpenCode agent is not the role stops and reports it. A Claude worker is plain Claude Code started with the policy's model and no agent flag: following the role's agent file as its contract is what makes it that role; it also names the agent file it followed in its first message, and it stops only if its model differs from the one the spec names. The coordinator writes the expected model into the spec for Claude workers; when the policy names no model, the spec says so and the worker only states its model.
- Orca CLI: call it with the absolute path given in the policy file and never search the filesystem for `orca` or the Orca app. Do not poll for coordinator messages: your task is this spec. When you need a decision, run `orca orchestration ask --environment local --question "<question>"`, then end your turn: Orca wakes you with the answer; otherwise work, then finish with `worker_done`.
- If a tool is denied by your permissions, do not work around it (for example by writing files through the shell). Stop and report it.
- `worker_done` carries a three-sentence summary, an explicit outcome, the files modified, and for review roles the path of a report holding the verdict. Send it with `--body-file`: write the summary to the file the policy names for you, then run `orca orchestration send --environment local --type worker_done --outcome <succeeded|failed> --subject "<short subject>" --body-file <file> --task-id <task_id> --dispatch-id <dispatch_id> --from <handle>`, taking `--task-id`, `--dispatch-id` and `--from` from the worker's Orca preamble (plus `--files-modified` / `--report-path` when relevant), so no message text appears on the command line. That file is part of every Task's Ownership.

## Escalate to the user (stop and ask)

New dependency, new environment variable, architecture decision not covered by the repo's documentation, contradiction between the task and that documentation, blocking security finding, file conflict between workers, write-scope violation found by the audit, plus the cases listed in the policy file.

## Completion

- After each accepted `worker_done`, decide: reuse the terminal, retain it, or release it (and for OpenCode workers, close it, see Dispatch). Do not finish while a settled worker is still reclaimable.
- If a worker fails to start or goes silent, do not relaunch, stop or abandon without the proof the guide requires. Read the receipt and follow its recovery reference.
- Final report: per Task, the outcome, the evidence and any unresolved blocker. During the run, summarize in 3 lines at most what was just done and what comes next.