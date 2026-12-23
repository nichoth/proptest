# proptest

Command line tool that sets up agent-driven
[property testing](https://recursion.wtf/posts/agents-and-property-tests/).

<details><summary><h2>Contents</h2></summary>

<!-- toc -->

- [Install](#install)
  * [Setup](#setup)
  * [Requirements](#requirements)
  * [What are we installing?](#what-are-we-installing)
  * [`proptest-campaign` skill](#proptest-campaign-skill)
    + [Fork](#fork)
  * [What `init` changes in your project](#what-init-changes-in-your-project)
  * [Commit the skills](#commit-the-skills)
- [Examples](#examples)
  * [Create Property Catalog with `antithesis`](#create-property-catalog-with-antithesis)
    + [1. Define Your Property Catalog](#1-define-your-property-catalog)
    + [2. Convert Properties to Tests](#2-convert-properties-to-tests)
    + [3. Fix](#3-fix)
  * [`inanna-malick/agent-skills`](#inanna-malickagent-skills)
    + [`proptest-campaign`](#proptest-campaign)
      - [Example Prompt](#example-prompt)
      - [`proptest-campaign` Full Workflow](#proptest-campaign-full-workflow)
      - [What a run leaves behind](#what-a-run-leaves-behind)
      - [Where the properties come from](#where-the-properties-come-from)
    + [`proptest-praxis`](#proptest-praxis)
- [Flags](#flags)
  * [Run without prompts](#run-without-prompts)
- [Run it again](#run-it-again)
- [Pinned sources](#pinned-sources)
- [End-to-end test](#end-to-end-test)

<!-- tocstop -->

</details>

## Install

Add the package as a dev dependency:

```sh
npm i -D @substrate-system/proptest
```

### Setup

Then run `init` in the root of your project:

```sh
npx proptest init
```

This will install skills and setup the conventions for issue tracking.

The `init` command asks which skill packs you want, whether to link the skills
for Claude Code, and which issue tracker to use. Then it prints its plan and
asks whether to go ahead. The options:

- **Install everything** installs skills and npm packages, and writes files.
- **Skills only** installs skills and writes files. It prints the npm
  commands instead of running them. bombadil does not work without its npm
  package, so it is skipped unless your `package.json` already lists it.
- **Cancel** changes nothing.

### Requirements

- Node 24 or later.
- For [bombadil](https://github.com/antithesishq/bombadil):
  - Linux (x64 or arm64) or macOS on Apple silicon (arm64). On other
    platforms `bombadil` is disabled.
  - A `package.json` in your project.
  - A Chrome-family browser, such as Chrome or Chromium. `init` warns you
    if it finds none, but does not install one.
  - With Yarn 2 or later, `nodeLinker: node-modules` in `.yarnrc.yml`.
    bombadil 0.9.0 does not run under its Plug'n'Play.

The hegel npm package has builds for Linux and Windows (x64 and arm64) and
for macOS on Apple silicon.


### What are we installing?

Skills are specific SHAs via Github (this repo pins an exact hash/version).

* `proptest-campaign` skill is forked from the source in `/inanna-malick`.
  See [`proptest-campaign` section](#proptest-campaign).
* [inanna-malick/agent-skills](https://github.com/inanna-malick/agent-skills),
* [hegeldev/hegel-skill](https://github.com/hegeldev/hegel-skill), and
* [antithesishq/antithesis-skills](https://github.com/antithesishq/antithesis-skills).

| Provider | Pack | `--pack` | Skills | npm package |
| --- | --- | --- | --- | --- |
| inanna-malick | proptest-campaign | `campaign` | `proptest-campaign` (this package's fork), `proptest-praxis`, `mutation-challenger`, `root-and-branch`, `write-agent-prompts`, `write-reports`, `write-plans` | none |
| inanna-malick | proptest-praxis | `praxis` | `proptest-praxis`, `mutation-challenger`, `root-and-branch`, `write-plans` | none |
| Antithesis | hegel | `hegel` | `hegel`, `hegel-review`, `antithesis-research` | `@hegeldev/hegel` |
| Antithesis | bombadil | `bombadil` | `antithesis-research`, and those that the `bombadil` binary installs | `@antithesishq/bombadil` |

The `proptest-campaign` option includes `proptest-praxis`.


### `proptest-campaign` skill

The `proptest-campaign` skill is a fork of
[the skill of the same name](https://github.com/inanna-malick/agent-skills/tree/main/skills/proptest-campaign)
in `inanna-malick/agent-skills`, by Inanna Malick.


#### Fork

The strategy for finding bugs is the same.

The difference is that the forked version works in **git worktrees**,
in a folder beside your root checkout. It keeps the property
suites in the repo.

When complete, it **merges verified work into the base branch**.


### What `init` changes in your project

- `.agents/skills/` holds the installed skills.
- `.claude/skills/` -- add links to Claude Code, if applicable.
- `skills-lock.json` is written by the `skills` command, which `init` uses to
  install skills.
- `package.json` and your lockfile get the packs' npm packages as dev
  dependencies. `init` uses npm, pnpm, yarn or bun, depending on the nearest
  lockfile in the project folder or a parent folder, up to the root of the git
  repository. With no lockfile it uses npm.
- `docs/agents/` gets `issue-tracker.md`, `triage-labels.md` and `domain.md`,
  if you choose a tracker.
- `AGENTS.md` gets a section between `<!-- proptest:start -->` and
  `<!-- proptest:end -->`. Text outside those markers is left alone.
- `CLAUDE.md` gets an `@AGENTS.md` line, if you choose Claude Code.

With the GitHub issue tracker option, `init` also offers to create five triage
labels in your GitHub repo. This needs the `gh` CLI, logged in. Otherwise `init`
prints the commands for you to run.


### Commit the skills

Commit `skills-lock.json` along with the skill folders, `.agents/skills/`
and `.claude/skills/`. That way **everyone on the project has the same skills**.

>
> [!WARNING]
> Do not run `npx skills update` on these skills. It moves them to the
> latest commit of the upstream default branch instead of the commit pinned
> here, which can break a skill's dependency set, because a newer skill may
> refer to skills that are not installed.
>


---

## Examples

### Create Property Catalog with `antithesis`

#### 1. Define Your Property Catalog

Use `antithesis` research skill. Prompt your agent to use `antithesis-research`
to create a property catalog:

```
Use the /antithesis-research skill to generate a property catalog. Use as
many agents as you want to create the catalog. IMPORTANT: do not fix anything,
only create properties.
```


#### 2. Convert Properties to Tests

After creating the property catalog,

```md
I want you to swarm agents that communicate with each other.
Goal: a test suite. We've got properties in
`antithesis/scratchbook/property-catalog.md`, and it's your job to do chaos
testing. Anything that can possibly go wrong on the web platform is on the
table. There are no limitations. Create property based tests in
[Hegel|Bombadil] using the [Hegel|Bombadil] skill packs. Do not run a workload
on the Antithesis platform.

IMPORTANT: Do not implement fixes when you find the problems. Instead write
them to a report as separate markdown files in `.scratch/faults/<*.md>` so I can
decide what to do next, and create an index page at
`.scratch/faults/_index.md` with a summary of the findings.

Each fault report must include: the property, the test file, the exact repro
command, and the Hegel `reproduceFailure` blob or Bombadil trace.
Save traces in `.scratch/faults/traces/`. For chaos faults, include the script
that injects the fault.

ALSO IMPORTANT: You may use web search tools if need be,
but generally restrict your outbound network connectivity.
```

#### 3. Fix

```md
Fix the faults I approved in `.scratch/faults/_index.md`, one at a time.
The tests already exist. Do not write new ones unless a fault has none.
Do not run anything on the Antithesis platform.

For each fault:

1. REPRODUCE. Replay the recorded failure and watch it fail. If it doesn't
   reproduce, mark it `unreproduced` and move on. Do not guess at a fix.
2. TRIAGE. Decide from evidence: bug in the code, or bug in the test?
   If it's the test, stop and write up why. I decide.
3. FIX the root cause. Check whether other open faults share it.
4. VERIFY. Replay the failure, then do a fresh run with a raised case count
   or time limit, then run the full test suite.
5. PIN. Keep the Hegel counterexample as an explicit `.example(...)`.
   Keep the Bombadil trace.
6. RECORD the status and evidence in the fault file. One commit per fault.

NEVER weaken, skip, or delete a property, narrow a generator, or add a
tolerance or retry to make a test pass.

When done, write a summary in local file `.scratch/faults/_status.md`.
```

---

### [`inanna-malick/agent-skills`](https://github.com/inanna-malick/agent-skills/tree/main/skills)

The inanna-malick skills go straight from code to tests.

#### `proptest-campaign`

The user supplies targets. The coordinator agent will pause to ask 2 to 4
questions about scope: which modules, what callers have to
guarantee, and how invasive a fix may be. If your project has no
`property-testing` library, such as `fast-check`, it asks whether to add one.
Without one the campaign stops.

Start with a clean working tree. The property suites are always kept: the
campaign commits them to the base branch.


##### Example Prompt

```md
Use the /proptest-campaign skill on this repo.

Start with these areas, then look further yourself:
* `<module or behaviour that worries you, and why>`
* `<another>`

Treat this as checking local correctness invariants, not as a security
review.

Out of scope: `<generated code, vendored dependencies, other folders>`.

We maintain this code, so a fix may change internal interfaces, but not
the public API.

Put the property suites in `test/<module>-properties`.

Use as many subagents as you want. Ask me your scoping questions before
you start the module workers.
```

Example middle part:

```md
Start with these areas, then look further yourself:
- `src/cache`: entries are invalidated in three places and I don't trust
  that every write path hits all of them.
- `src/codec`: the streaming decoder was added later than the whole-buffer
  one, and they should agree on every input.
```


##### `proptest-campaign` Full Workflow

1. **Setup**. Start with `/proptest-campaign` in your harness.
   The coordinator checks that the working tree is clean and settles
   the base branch, which is where verified work will land. If you start on the
   default branch, that is `proptest--campaign`. Otherwise it is the branch you
   are on. It creates a campaign folder beside your checkout,
   `<repo>.campaign-<id>/`, where `<id>` is the start date. Two agents read
   the docs, code and history, and then it asks you its scoping questions.
   After that it runs your tests in a clean worktree in the campaign folder.
   If they fail, the campaign stops.
2. **Discovery**, per module. A worker using `proptest-praxis` derives
   properties and writes a property suite, in a worktree of its own. When a
   test fails, the worker decides whether the code or the test is wrong.
    - If the input was one callers are not allowed to pass, the test was wrong
      and gets corrected.
    - If the code is wrong, the worker patches it on the spot and runs again,
      because one bug often hides the next. It repeats until the suite is green.
    - Each confirmed bug is written up as a case note with its diff and
      a standalone regression test.
3. **Challenge**. A separate agent using `mutation-challenger` plants realistic
   bugs in the now-green module. Any it gets past the suite means a missing
   property, and the worker widens the suite to catch it.
4. **Consolidation**. An agent using root-and-branch groups the case notes by
   underlying cause, searches the codebase for the same mistake elsewhere,
   and writes one fix per cause. It runs each fix against the property suites
   and the full test suite.
5. **Staging**. A fresh agent per fix confirms the regression test fails before
   the fix and passes after, commits it on a branch named
   `proptest--<id>--fix-<slug>`, and drafts the report with `write-reports`.
   A finding that needs a decision gets a `proptest--<id>--repro-<slug>` branch
   that reproduces it, and no fix. A finding that your security policy routes to
   private handling stays in the campaign folder, in a clone.
6. **Verification**. A skeptical agent, on a different model family if
   available, reads each report cold and runs every command in it.
   Anything it can't reproduce goes back for repair.
7. **Merge**. The coordinator rebases each verified fix, and then each challenged
   suite, onto the base branch, runs your tests, and fast-forwards the base
   branch to it. A property that fails because of an unmerged finding is
   committed as skipped. A branch that conflicts or fails its tests gets one
   retry, and is then left for you.
8. **Summary**. A fresh agent writes the summary from the files on disk. The
   coordinator commits it, unless git ignores `.scratch/`, and removes the
   worktrees and branches that were merged.

##### What a run leaves behind

- **The base branch**, with the property suites, the fixes and their regression
  tests. The campaign never pushes, and never merges into your default branch.
  If the base branch is `proptest--campaign`, review it and then merge it:

```sh
git switch main
git merge proptest--campaign
```

  Merge or delete it before you start another campaign from the default branch.
- **The summary**, `.scratch/proptest-campaign-<id>/summary.md`. It lists the
  tests, the fixes and a checklist of what is left to do. The reports are in
  `reports/` beside it.
- **The campaign folder**, `<repo>.campaign-<id>/`, beside your checkout. It
  holds the working notes and any findings that need private handling.
- **Unmerged branches**, each with its worktree in the campaign folder. The
  summary lists them.

##### Where the properties come from

1. A contract scout reads the README, API docs, examples, CI config and lint
   baselines, and writes `state/recon.md`, with every claim tagged by its
   source.
2. An archaeologist reads the code and git history and writes
   `state/archaeology.md`: a list of invariant obligations at `file:function`
   coordinates. These are mostly producer/consumer pairs such as serialize and
   parse, or planner and executor, plus old core assumptions that later features
   were retrofitted onto.
3. Each module worker gets `proptest-praxis` and a 10 to 15 line brief,
   and derives the properties itself.


#### `proptest-praxis`

How the `proptest-praxis` skill derives properties:

* It reads the public signatures, docs and existing tests before the
  implementation, and writes a naive reference model from those.
* It then reads the implementation to aim generators at internal cutoffs
  and boundaries.
* It picks the strongest oracle available, in order: comparison with the
  reference model, comparison of two in-repo implementations, external test
  vectors, then metamorphic checks.
* `references/domain-lenses.md` is a menu of typical invariants per
  domain: caches and storage, parsers and codecs, compilers and numerics, FFI.

In a campaign, the closest thing to a property list is
`invariants/<module>.md` in the campaign folder, which each worker writes
after its suite is green. The `mutation-challenger` skill then tests that
suite by seeding realistic bugs and reporting which missing property let each
one survive.



---


## Flags

| Flag | Values | Effect |
| --- | --- | --- |
| `--pack` | `campaign`, `praxis`, `hegel`, `bombadil`. Repeatable. | Packs to install. Skips the provider and pack questions. |
| `--agent` | Any agent name the `skills` CLI knows, such as `claude-code`. Repeatable. | Agents to install for. `universal`, which is `.agents/skills/`, is always included. Skips the Claude Code question. |
| `--tracker` | `local`, `github`, `none` | Where issues are tracked: markdown files in `.scratch/`, GitHub Issues, or neither. Can be given only once. Skips the tracker question. |
| `--no-npm` | boolean | Install skills only, and print the npm commands instead of running them. |
| `--force` | boolean | Reinstall what is already installed, and overwrite the docs in `docs/agents/`. |
| `--yes` | boolean | Install without asking for consent. Also creates the GitHub labels when the tracker is `github`. |

Command `npx proptest init --help` lists them too.

### Run without prompts

Pass args `--pack`, `--agent`, `--tracker` and `--yes`. It will run `init`
without questions:

```sh
npx proptest init \
    --pack campaign --pack hegel \
    --agent claude-code \
    --tracker local \
    --yes
```

In a terminal, `init` still asks about anything you leave out. `--yes` only
answers the consent and GitHub label questions.

When stdin is not a terminal, such as in CI, `init` asks nothing:

- `--pack` is required. Without it, `init` prints a usage message and exits
  with an error.
- Without `--yes`, it prints the plan, changes nothing, and exits with an error.
- Without `--agent claude-code`, skills are not linked for Claude Code.
  (They are installed in the generic `.agents` folder though.)
- Without `--tracker`, no tracker docs are written.

---

## Run it again

It is safe to run `init` again. It skips skills that are already installed
for every agent you name, and fills in missing ones. Name a new agent with
`--agent` to add the skills you already have for it. `init` keeps the docs
that already exist in `docs/agents/`, and replaces its own section in
`AGENTS.md` instead of adding a second one. It leaves a pack's npm package
alone if your `package.json` already lists it. If bombadil is listed but its
skills are missing, `init` only runs bombadil's own setup command, so install
your project's dependencies first. `init` never removes a pack.

If a command fails, `init` stops there and prints which steps finished and
which remain. Running it again fills in the rest.

The `AGENTS.md` section describes the packs and tracker of the latest run,
so name every pack you use each time.

If none of the packs you name can be used, `init` leaves `AGENTS.md` and
`CLAUDE.md` as they are. That happens when bombadil is the only pack, and
either the project has no `package.json`, the platform is not supported, or
you choose skills only and the package is not listed in `package.json`.

Use `--force` to reinstall packs that are already there, including their
npm packages (unless you choose skills only), and to overwrite the docs in
`docs/agents/`. Any edits you made to those skills or docs are lost. You
also need `--force` to change to a different tracker, because the existing
`issue-tracker.md` is kept without it.

## Pinned sources

The packs and the commit pinned for each source are in `src/manifest.ts`.
Two scripts keep them in step with upstream. Both need git and the network.

```sh
npm run check-pins
```

This fetches every source at its pinned commit and checks for drift. It
fails if a skill named in the manifest is missing from its source, and
prints the skill and the source. It also compares the links in the
proptest-campaign and proptest-praxis root skills with the dependencies
listed in the manifest, and fails if they differ. The links of
proptest-campaign are read from the fork in `src/skills/`.

The check also fails if upstream's `skills/proptest-campaign` at the pin
differs from the record in `src/skills/upstream.json`, which holds the commit
the fork was taken from and a hash of each file there.

```sh
npm run bump-pins
```

This moves every pin to the latest upstream commit, then runs the same
check. The new pins stay in the file even if the check fails, so you can
fix the manifest. Rename or remove each missing skill, and add each new
link to the pack's `dependencies` or `ignoredLinks`.

If the check reports that upstream's `proptest-campaign` changed, editing the
manifest does not fix it. Update the fork instead:

1. Compare upstream's `skills/proptest-campaign` at the `sha` in
   `src/skills/upstream.json` with the same folder at the new pin.
2. Bring the changes you want into `src/skills/proptest-campaign/`.
3. In `upstream.json`, set `sha` to the new pin. In `files`, set the hash that
   the check printed for each changed or added file, and delete each file it
   reported as removed. If the folder moved, change `path` too.
4. Run `npm run check-pins` again.

## End-to-end test

The end-to-end tests run the built CLI with the real `skills` CLI and the
network. They are off by default. After `npm test` has built them, run:

```sh
PROPTEST_E2E=1 node dist/test/index.js
```
