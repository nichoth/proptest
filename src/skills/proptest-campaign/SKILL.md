---
name: proptest-campaign
description: "Run a repository-wide property-testing campaign: specialize API contracts and contributor policies once, separate discovery, mutation adequacy, root-and-branch class closure, clean-branch drafting, and executable skeptical triage across isolated subagents, and deliver hardened suites or verified patches."
---

# Property-testing campaigns

**Staged partial evaluation and incentive-separated swarms**.

Every repository defines an implicit specification theory: which operations
claim totality over arbitrary inputs versus partiality under
**Design-by-Contract** caller preconditions, where retrofitted modes cross older
representation strata, how structural refactor radius and suite retention adapt
to maintainer latitude, and how contributions route across pull requests,
specification questions, or maintainer notes. Isolated unit suites verify
**local sections** on individual module covers `U_i`, yet miss both pairwise
`U_i ∩ U_j` section mismatches (`Im(produce) ⊈ Pre(consume)` across
normalization, encoding, or lifetime boundaries) and multi-module cycle
inconsistencies around `U_i -> U_j -> U_k -> U_i` where pairwise transitions
exist locally yet fail to reconcile into one global representation gauge;
meanwhile, combining specification, code reading, testing, and report writing
inside one context window creates a **Holmström principal–agent problem**
(favoring shallow passing checks and sprawling transcripts). As a structural
design synthesis modeled on **Futamura partial evaluation**
(`specialize(workflow, repo_model)`), orchestrate the campaign across
incentive-separated subagents: map the repository's contract model once at
`target_sha`, unfold self-contained sub-skills into an external workspace,
verify local covers `U_i`, pairwise `U_i ∩ U_j` interface obligations, and
multi-module cycles, and coordinate narrow subagent waves from concise one-line
receipts.

Begin the coordinator session with this skill; load
[`write-agent-prompts`](../write-agent-prompts/SKILL.md) and
[`write-reports`](../write-reports/SKILL.md) when unfolding per-bucket output
skills under `state/skills/<bucket>/SKILL.md` (either upfront in §1 or at the
start of §3 once consolidation confirms which output buckets are active). Pass
focused role references by explicit absolute file path so subagents never ingest
orchestration stages outside their role:
- **Stage-1 contract scout:**
  [`references/contract-recon.md`](references/contract-recon.md)
- **Stage-1 archaeologist:**
  [`references/repo-archaeology.md`](references/repo-archaeology.md)
- **Stage-2 module workers:** [`proptest-praxis`](../proptest-praxis/SKILL.md)
  plus the single matched harness guide under `proptest-praxis/references/`
  (`rust.md`, `python.md`, `go.md`, or `rust-driver.md`) and
  [`proptest-praxis/references/domain-lenses.md`][domain-lenses]
  (or specialize the active domain slices directly into
  `state/operating-model.md`)
- **Stage-2b adequacy challengers:**
  [`mutation-challenger`](../mutation-challenger/SKILL.md)
- **Stage-3a consolidation/repair workers:**
  [`root-and-branch`](../root-and-branch/SKILL.md)

Because subagents do not inherit coordinator context (and subagent-hosted
coordinators may need to register custom worker definitions on Turn 1 when
workspace agent profiles are not auto-populated), pass
[`references/security-surfaces.md`](references/security-surfaces.md) by explicit
absolute path to archaeology, module, adequacy, consolidation, and
skeptical-verifier subagents **only** on authorized defensive-review model tiers
where extended native diagnostics and trust-boundary checks are active; omit it
on general-purpose API tiers.

## 1. Staging, archaeology, and local skill unfolding

- **Order at the start of a run:** the campaign runs in the developer's own
  repository. Finish each step before the next.
  1. Run `git status --porcelain` in the checkout. If it prints anything, stop
     and tell the developer.
  2. Settle the base branch, then the run id (both below), and create the
     campaign folder.
  3. Run Stage 1. Recon and archaeology read the checkout in place, read-only,
     and write to the campaign folder: give each subagent the absolute path of
     its output file under `<campaign-dir>/state/`. Apart from step 2 and the
     dependency commit in step 4, the checkout stays untouched through Stage 3.
     Only §4 and §5 change it after that.
  4. Ask the scoping questions (`VoI` below). If the language has a
     property-testing library (`fast-check` for JS and TS, `hypothesis` for
     Python, `proptest` for Rust) and the project lacks it, always ask whether
     to add it as a dev dependency. On yes, add it in the checkout with the
     project's package manager and commit only the manifest and lockfile to the
     base branch, now. If the project has no lockfile, do not create one. On no,
     stop the campaign: without the library there is no suite to keep.
  5. Record `target_sha`: the base branch's commit at this point
     (`git rev-parse HEAD`). Recon stays valid across the dependency commit.
     Then write the `state/` files described below.
  6. Create the clean tree with
     `git worktree add --detach <campaign-dir>/trees/work <target_sha>`,
     install its dependencies (below),
     and run the project's test command there. If the tests fail, stop and tell
     the developer. A red baseline is not a campaign finding.
  7. Go on to §2.
- **Run id and names:** the run id is the start date, `YYYY-MM-DD`. If a
  campaign folder, a summary folder or a branch already uses that id, append
  `-2`, then `-3`, and so on. Use these names exactly, so that an earlier run's
  leftovers never collide with this one:

  | Thing | Name |
  | --- | --- |
  | Campaign folder (`<campaign-dir>`) | `<repo>.campaign-<id>/` |
  | Suite branch | `proptest--<id>--suite-<module>` |
  | Fix branch | `proptest--<id>--fix-<slug>` |
  | Repro branch | `proptest--<id>--repro-<slug>` |
  | Summary folder | `.scratch/proptest-campaign-<id>/`, in the checkout |
  | Integration branch | `proptest--campaign` |

  The campaign folder sits beside the checkout. The integration branch is shared
  by all runs: it is the base branch of a run that starts on the default branch.

- **Base branch:** verified work merges into the base branch, never into the
  repository's default branch. Find the default branch with
  `git symbolic-ref --short refs/remotes/origin/HEAD` (drop the `origin/`). If
  that is not set, it is `main`, or else `master`. If neither exists, ask.
  - *The checkout is on the default branch:* the base branch is
    `proptest--campaign`.
    - It does not exist: `git switch -c proptest--campaign`.
    - It exists and `git merge-base --is-ancestor proptest--campaign <default>`
      succeeds: `git switch proptest--campaign`,
      then `git merge --ff-only <default>`.
    - It has commits that the default branch lacks: stop, and tell the developer
      to merge it or delete it.
  - *The checkout is on any other branch:* that branch is the base branch.
- **Setting up a worktree:** in every worktree that will run tests, install
  dependencies right after `git worktree add`, with the command that matches the
  lockfile:
  - `package-lock.json` -> `npm ci --prefer-offline --no-audit --no-fund`
  - `pnpm-lock.yaml` -> `pnpm install --prefer-offline --frozen-lockfile`
  - another package manager's lockfile -> that manager's frozen install
    (`yarn install --immutable`, or `--frozen-lockfile` on Yarn 1;
    `bun install --frozen-lockfile`)
  - a `package.json` with no lockfile ->
    `npm install --prefer-offline --no-audit --no-fund --no-package-lock`
  - no `package.json` -> the build recipe in `state/operating-model.md`, in the
    package manager's locked mode if it has one

  The install must never write a lockfile. A worktree has only tracked files,
  and `.agents/` is often ignored, so give subagents every skill file by its
  absolute path in the developer's checkout.
- **Coordinator context budget and incremental ledger checkpoints:**
  - Work inside the campaign folder, which is beside the checkout and never
    inside its git tree. It holds the worktrees and module snapshots under
    `trees/`, plus `state/`, `env/`, `requests/`, `cases/`, `invariants/`,
    `reviews/`, and `out/`. Keep `trees/work` clean: it is the tree that patches
    are checked against.
  - Keep `out/` as a clean reader-focused projection free of scratch or
    `.review-*` files; keep raw source hunks, test scripts, patch diffs, and
    runner logs out of the coordinator's context; close completed subagents at
    stage boundaries (resuming or spawning workers onto persistent
    `trees/suite-<module>` worktrees when challenge/triage feedback returns);
    and update `state/ledger.md`, `invariants/<module>.md`, `cases/<id>.md`, and
    `reviews/<id>.md` incrementally in place at **every** stage boundary.
- **Host build runners, quiet `env/run-ci` wrappers, and multi-runtime cache
  hygiene:**
  - Wrap native build/test commands in a small `env/run-ci` script that
    redirects verbose output to unique per-snapshot logs
    (`env/logs/<snapshot>-<run>.log`) and prints **only** compact
    `(exit_code, minimal_input, [func @ file:line])` summaries—never dumping raw
    child `stderr` to terminal `tool_result` stdout.
  - Isolate compiled build directories (`CARGO_TARGET_DIR`) per snapshot while
    sharing read-only package caches (`cp -al` strictly on immutable dependency
    directories, never on `src/` or `tests/`!), pass explicit memory limits to
    heavy static analyzers on large baselines, export `.git`-free build-metadata
    fallbacks where version hooks expect `.git`, and **purge framework DI/test
    caches while scrubbing inherited runtime config variables between
    multi-version iterations** (`Python 3.11 -> 3.13`, `PHP 8.3 -> 8.4`,
    `JDK 17 -> 21`) so runtime-conditional capability checks never
    cross-contaminate.
  - When compilers or test libraries are missing on the host, delegate setup via
    `requests/env-<id>.md` to an **environment-setup subagent** scoped strictly
    to `<campaign-dir>/env/` (the one role suited to a fast lightweight model
    tier) and pass `env/<id>.md` by path only when created.
- **Parallel Stage-1 contract recon and archaeology
  (`full-capability peer tier`):**
  - *Contract scout
    ([`references/contract-recon.md`](references/contract-recon.md)
    `-> state/recon.md`):* map public API contracts, contributor/routing
    policies, package layer-direction DAGs, CI matrices, deprecation shims, and
    static-analysis baselines with exact source tags.
  - *Repository archaeologist
    ([`references/repo-archaeology.md`](references/repo-archaeology.md)
    `-> state/archaeology.md`):* map `Stratum 0` vs. `Stratum 1` assumptions,
    brittle bugfix neighborhoods, `produce <-> consume` obligations
    (`Im(produce) ⊆ Pre(consume)`), and two-consumer shared-input paths strictly
    by current-`HEAD` `file:function` coordinates without commit SHAs.
- **Value of information (`VoI`) and speaker authority:** present inferred
  defaults concisely and pause to ask the `2–4` unresolved questions with
  positive `VoI` whenever answers branch target selection, API preconditions,
  refactor invasiveness, **where property suites live** (only when the test
  layout does not make it obvious), output buckets (`out/pr/`,
  `out/discussion/`, `out/maintainer/`), or build conventions—separating
  documented caller contracts from incidental caller habits. Property suites are
  always kept and committed, so do not ask whether to keep them.
- **Unfolding repo-specific skills and shared domain fixtures (`state/`):**
  - `operating-model.md`: `target_sha`, source-cited API contracts and caller
    preconditions, layer-direction DAG constraints, non-goals,
    contributor/routing rules, matched harness reference (`rust.md`,
    `python.md`, `go.md`, or `rust-driver.md`), active domain slices specialized
    from
    [`proptest-praxis/references/domain-lenses.md`][domain-lenses],
    where property suites live, and `0.5–3s` leaf-loop recipes.
  - `domain-fixtures.md` (optional—when multiple modules share schemas or
    expensive setup): shared **uninterpreted finite sort** vocabularies (`Atom`,
    `Node`, `Scope`, including `"0"`/`"5"` integer-string keys), **one-time
    worker-startup fixture pools** indexed by small integer handles
    (`< 1ms`/trial), planted boundary instances, and in-repo **McKeeman
    differential** pairs.
  - `skills/<bucket>/SKILL.md` (unfolded here or at the start of §3): unfold
    only the `1–2` active outward-authoring skills (`pr`, `maintainer`,
    `discussion`) in `3–5` dense, **self-contained** paragraphs (zero dangling
    relative `references/` links) via
    [`write-agent-prompts`](../write-agent-prompts/SKILL.md) from
    [`write-reports`](../write-reports/SKILL.md) and `state/recon.md`, keeping
    sandbox mechanics in the subagent's task brief.
  - `ledger.md`: incrementally maintained index of module snapshots,
    `invariants/<module>.md` receipts
    (`Im(produce) ⊆ Pre(consume) @ file:line`), adequacy probe counts
    (`caught / uncaught`), `requests/<id>.md` tickets, and `cases/<id>.md`
    equivalence classes.

## 2. Snapshot discovery, Rely–Guarantee lifting, and mutation adequacy

- **Suite worktrees and discovery autonomy:**
  - Give each module its own worktree of the developer's repository, on its
    suite branch:
    **`git worktree add -b proptest--<id>--suite-<module> <campaign-dir>/trees/suite-<module> <target_sha>`**,
    then install its dependencies (§1). The worker patches bugs and keeps its
    suite there, and **commits nothing** (no `git add`, `git commit` or
    `git stash`, which would write to the developer's repository): the worktree
    is scratch until §4 turns it into one clean commit.
  - Spawn a fresh peer worker with
    [`proptest-praxis`](../proptest-praxis/SKILL.md), the matched
    `proptest-praxis/references/` guide, `env/run-ci` (plus
    `domain-fixtures.md`, `domain-lenses.md`, `env/<id>.md`, or
    `references/security-surfaces.md` when active), and a `10–15` line boundary
    brief. **Keep the live property suite intact inside the patched green
    `trees/suite-<module>` worktree** for downstream mutation challenging and
    Stage-3 patch hammering.
  - Enforce **zero premature local filtering (`Pass-alpha`)**: emit one atomic
    `cases/<module>-<n>.md` per confirmed defect (verifying via
    `patch --dry-run -p1 -d trees/work` that each case's diff applies cleanly in
    isolation onto `trees/work` whenever multiple defects touch one file, plus a
    standalone native regression test and any retired static-analysis baseline
    entries), separate unconditional **`Cleared-Wall` proofs**
    (`Im(produce) ⊆ Pre(consume) @ file:line`) from **sampled non-discovery**
    (recording generator bounds, trial counts, and `JTMS` reopen triggers), and
    state `Pre(f) / Post(f)` and pairwise `Im(produce) ⊆ Pre(consume)` interface
    contracts plainly in `cases/` and `invariants/<module>.md`.
- **Rely–Guarantee composition and upward caller lifting:** dispatch targeted
  composition checks against `requests/<id>.md`
  (`Im(produce) \ Pre(consume) != ∅` obligations and multi-module cycles) and
  `requests/lift-<id>.md`: whenever a discrepancy sits at an internal function
  `f`, trace `public_entry -> ... -> f` to verify empirically whether
  **idiomatic caller construction** reproduces `f`'s discrepancy under release
  builds (`--release`, `-O2 -DNDEBUG`, `python -O`).
- **Mutation-adequacy stopping criterion:** once `invariants/<module>.md` is
  green, dispatch a fresh challenger with
  [`mutation-challenger`](../mutation-challenger/SKILL.md) (in
  `trees/challenge-<module>`, a plain copy of the suite worktree without its
  `.git` file, made again before each replay:
  `rm -rf trees/challenge-<module> && cp -R trees/suite-<module> trees/challenge-<module> && rm trees/challenge-<module>/.git`,
  with its own build target directory, inheriting
  `references/security-surfaces.md` when active) across a `6–10` probe plan of
  realistic semantic edits; resume or spawn the `proptest-praxis` worker on
  `trees/suite-<module>` to widen the oracle or generator and replay all
  declared non-equivalent probes until **`0` survivors** remain.

## 3. Root-and-branch consolidation, clean-branch staging, and skeptical triage

- **Root-cause equivalence-class consolidation (`Stage 3a`):**
  - When `cases/` is empty, leave `out/` empty and go on to §4, which merges the
    suites either way. Whenever `cases/` contains confirmed defects, dispatch a
    consolidation worker with [`root-and-branch`](../root-and-branch/SKILL.md)
    (plus `references/security-surfaces.md` when active) *before* report
    drafting.
  - Collapse co-originating `cases/<id>.md` symptoms sharing one broken
    invariant, pan generative syntactic habits across all workspace packages,
    decouple cross-bucket hunks on shared files (`git apply --check` against
    `trees/work`), **hammer candidate fixes against the Stage-2 property
    suite(s)** (via `TARGET_ROOT` for external drivers, or by copying in-tree
    property test files + the consolidated Stage-3a diff onto
    `trees/hammer-<slug>`, a plain copy of `trees/work` without its `.git` file
    (delete the copy afterwards; `trees/work` stays clean), rather than running
    against Stage 2's already-patched `src/`) **and full workspace integration
    suite**, and write one consolidated `cases/<slug>.md` note per
    single-decision fix.
- **Fresh-context clean-branch staging (`Stage 3b`):**
  - Dispatch a fresh-context bucket writer holding *only* `cases/<slug>.md`,
    `state/operating-model.md`, `state/skills/<bucket>/SKILL.md`, and
    `env/run-ci` inside a tree of its own (never pushing to remotes), with
    dependencies installed (§1). The bucket decides which:
    - `pr`:
      `git worktree add -b proptest--<id>--fix-<slug> <campaign-dir>/trees/fix-<slug> <target_sha>`.
    - `discussion`:
      `git worktree add -b proptest--<id>--repro-<slug> <campaign-dir>/trees/repro-<slug> <target_sha>`.
      It holds a reproduction and no fix, so only `Red` applies.
    - `maintainer`:
      `git clone --shared <checkout> <campaign-dir>/trees/maintainer-<slug>`,
      then `git switch -c fix/<slug> <target_sha>` (or `repro/<slug>`) in that
      clone. No branch, commit or file for the item may reach the developer's
      repository.
  - Have the writer verify pre-fix `Red` and post-fix `Green` from
    `target_sha`—**treating `cases/<slug>.md` prose as fallible orientation and
    deriving every `file:line`, symbol, and root-cause claim directly from
    `target_sha`, `git diff`, and raw `Red` output**—prune static-analysis
    baselines strictly on modified files, commit on that tree's branch, and
    draft `<campaign-dir>/out/<bucket>/<slug>.md` cold.
- **Executable cross-family skeptical triage (`Stage 3c`):**
  - Route each staged `out/<bucket>/<slug>.md`, `state/operating-model.md`, and
    branch to a fresh **skeptical verifier** (`read-only` on `trees/` and
    `out/`, executing in a disposable clone, holding
    `references/security-surfaces.md` when active)—run on an orthogonal model
    family (such as `DeepSeek`) when available to break self-preference bias.
  - Have the verifier read `out/<bucket>/<slug>.md` cold alongside
    `state/operating-model.md`, primary docs, and existing tests, **execute
    every reproduction and regression command across debug and release builds**
    (plus inline fenced snippets), verify sibling closure, caller preconditions
    (`cited` vs. `unverified`), and contributor bucket fit (downgrading findings
    out of `out/maintainer/` whenever upstream parsers or caller contracts block
    cross-boundary reachability), and confirm **`1:1` parity between prose and
    observed execution** in `reviews/<id>.md`, routing any overreach or gap back
    for repair before recording the verified handoff in `state/ledger.md`.
  - When the verifier moves an item **out of** the `maintainer` bucket, you, not
    the verifier, move its report to the new bucket's folder and fetch its
    branch from the clone, running in the checkout:
    `git fetch <campaign-dir>/trees/maintainer-<slug> fix/<slug>:proptest--<id>--fix-<slug>`.
    Add a worktree for it
    (`git worktree add <campaign-dir>/trees/fix-<slug> proptest--<id>--fix-<slug>`),
    install, and correct the branch name in the report. Record it in
    `state/ledger.md` as a verified `pr` fix; it then joins §4 like any other.
    For a `repro/<slug>` branch, use the repro names.
  - When an item moves **into** the `maintainer` bucket, have a writer stage it
    again in a clone as above, move its report to `out/maintainer/`, then remove
    its worktree and delete its branch from the developer's repository
    (`git worktree remove --force`, `git branch -D`). Record the new bucket in
    `state/ledger.md` and in `cases/<slug>.md`, so that §4 and §5 do not treat
    it as a `discussion` or `pr` item.
  - The run does not end here. `out/` is the input to §4 and §5.

## 4. Merge verified work into the base branch

Do this yourself, one branch at a time. Never push, never merge into the
repository's default branch, and never run `git reset --hard` or any other
command that discards work in the developer's checkout. Before the first merge,
check that the checkout is still on the base branch with a clean working tree.
If it is not, stop and tell the developer.

- **What merges, in this order:**
  1. Each fix in the `pr` bucket that `state/ledger.md` records as verified by
     the skeptic, in ledger order.
  2. Each suite whose mutation challenge has finished and whose tests pass,
     which step 3 of **Merge each branch** decides. The challenge has finished
     when every planned probe has run and the worker has widened the suite and
     replayed the survivors at least once. Probes that still survive do not
     block it. They become to-dos in §5.

  Nothing else merges. Record in `state/ledger.md` why each other fix or suite
  was left. A `discussion` item keeps its repro branch and worktree. A
  `maintainer` item stays in the campaign folder.
- **Prepare each suite branch whose challenge has finished**, once every fix has
  merged or been left. Dispatch a subagent into `trees/suite-<module>` with the
  absolute paths of `state/ledger.md`, `cases/` and `out/`. From the ledger and
  `cases/`, not from the code alone, it takes which fixes merged and which
  finding each failing property belongs to. Which items are in the `maintainer`
  bucket it takes from `out/`: an item is in that bucket when its report is
  `out/maintainer/<slug>.md`, whatever the ledger or its case file says. It
  must:
  1. Write the worktree's source patches to
     `<campaign-dir>/cases/suite-<module>.patch`
     (`git diff --binary -- <source files>`), then restore those files with
     `git restore -- <source files>`. Move any new source file to
     `<campaign-dir>/cases/`, and the standalone regression tests too, because
     those belong to the fix branches.
  2. Move every property tied to a `maintainer` item to
     `<campaign-dir>/out/maintainer/<slug>/`, with its saved seeds, fixtures and
     comments, and anything else that would reveal the item. Never leave a skip
     or a comment that names it.
  3. Skip every property that fails because of a finding that did not merge,
     with a comment that names its report
     (`.scratch/proptest-campaign-<id>/reports/<slug>.md`, which §5 creates).
     Decide this from the ledger: merged fixes reach this branch only with the
     rebase below. Use the test runner's skip, never an expected-failure marker.
     A randomized property can pass by chance, and an expected failure that
     passes turns the branch red.
  4. Stage the suite files by path and commit them as one commit, with a message
     that names the module and no finding.
- **Merge each branch**, working in its own worktree:
  1. `git rebase <base-branch>`.
  2. Install again (§1) if the rebase changed the manifest or lockfile in this
     worktree.
  3. Run the project's test command. For a fix, confirm that its regression test
     is among the tests that ran. For a suite, confirm that its properties are.
  4. If all of that is green, run `git merge --ff-only <branch>` in the
     checkout. The tree that was tested is the tree that lands.
  5. Record the commit that landed in `state/ledger.md`: the branch's tip after
     the rebase (`git rev-parse <branch>`). Hashes from before the rebase are
     stale.
  6. If the rebase conflicts or the tests fail, run `git rebase --abort` if a
     rebase is in progress, then give the branch one retry: a subagent in that
     worktree repeats the rebase, resolves the conflict or the failure and, for
     a fix, confirms again on the new base that its regression test is red
     without the fix and green with it. Then go on from step 2. If it still
     fails, abort any rebase in progress, leave the branch and its worktree in
     place, record why in `state/ledger.md`, and go on to the next branch.

## 5. Summary and cleanup

- **Write the summary:** dispatch a fresh-context subagent with
  [`write-reports`](../write-reports/SKILL.md), the template below, the values
  of `<id>`, `<target_sha>`, the base branch and the campaign folder, and the
  absolute paths of the checkout, `state/ledger.md`, `invariants/`, `cases/`,
  `reviews/` and `out/`. Do not describe the results to it. Its brief says to:
  - write `.scratch/proptest-campaign-<id>/summary.md` in the checkout, and copy
    `out/pr/*.md` and `out/discussion/*.md` to `reports/` beside it;
  - take every count, path and commit from those files and from
    `git log <target_sha>..HEAD` in the checkout, never from you;
  - copy nothing from `out/maintainer/`, and give only the number of
    `maintainer` items: no component, property, probe or request that would
    reveal one, whichever file mentions it. The ledger, `invariants/`, `cases/`
    and `reviews/` describe those items too: `invariants/<module>.md` still
    states a property that §4 moved out of the suite, so list under "Property
    suites" only properties that are in the suite files committed to the base
    branch.
- **Commit it:** if
  `git check-ignore -q .scratch/proptest-campaign-<id>/summary.md` succeeds,
  leave the folder uncommitted. Otherwise commit that folder alone to the base
  branch.
- **Clean up**, touching only names that carry this run's id or lie in its
  campaign folder:
  - For each branch that merged: `git worktree remove --force` on its worktree
    (it holds build output), then `git branch -d <branch>`.
  - `git worktree remove --force <campaign-dir>/trees/work`, and delete the
    plain copies, `trees/challenge-<module>` and any `trees/hammer-<slug>`.
  - Keep every unmerged branch with its worktree, and keep the campaign folder.
- **Final message:** give the path of the summary and the number of to-dos. When
  the base branch is `proptest--campaign`, also say how to merge it:
  `git switch <default>`, then `git merge proptest--campaign`.

Summary template. Keep these headings in this order. An empty section says
"None."

```markdown
# Property-testing campaign <id>

Tested commit `<target_sha>`. Merged into `<base branch>`.
Working files: `<campaign folder>`.

## Property suites

### <module>

Run with `<command>`. Mutation probes caught: <n> of <m>.

- `<test file>`: `<property name>` -- <the law, one line>

## Fixed

- <component>: <broken invariant, one line>. Commit `<sha>`.
  Regression test `<path>`. Report `reports/<slug>.md`.

## To do

- [ ] Decide: <question>. Report `reports/<slug>.md`. `<property>` is
      skipped until then.
- [ ] Merge by hand: `<branch>` (<why it did not merge>).
- [ ] Missing property: <module>: the edit "<probe>" was not caught
      (<what the suite does not vary or assert>).
- [ ] Not proven: <module>: <what was sampled, with bounds>. Look again
      when <trigger>.
- [ ] Open request: <cross-module question>.
- [ ] Held back: <n> findings need private handling. They are in
      `<campaign folder>/out/maintainer/`.

## Not covered

- <module or area>: <reason>.
```

Use [`references/methods.md`](references/methods.md) when grounding these
staging, incentive-separation, modular-verification, and skeptical-triage
principles.

[domain-lenses]: ../proptest-praxis/references/domain-lenses.md
