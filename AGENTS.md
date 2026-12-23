<!-- redeye:start -->
## Agent skills

### Issue tracker

Issues are tracked as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default label vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout. See `docs/agents/domain.md`.
<!-- redeye:end -->

## Build and test

- `npm run build` bundles `src/cli.ts` with esbuild into `dist/cli.js`
  (the `proptest` bin). Dependencies stay external. `dist/` is gitignored.
- `npm test` runs `scripts/test.sh`: build, `tsc --noEmit` over `src`,
  `scripts` and `test`, bundle `test/index.ts` to `dist/test/index.js`, run
  it with node.
  Tests use `@substrate-system/tapzero`; a failing test exits non-zero.
- CLI-level tests spawn the built `dist/cli.js` (path read from the `bin`
  field in `package.json`), so they always exercise the real build.
- To test CLI flags that only show up in a successful `init`, use
  `cliWithStubSkills()` in `test/index.ts`. It runs a copy of the built CLI
  beside a stub `skills` package that records its arguments, so no network
  is needed. A new runtime dependency of `src/cli.ts` or `src/env.ts` must
  be symlinked there too.
- yargs 18 ships no types for its Node entry points. `src/types/yargs.d.ts`
  declares them as untyped modules.
- `test/index.ts` is the only test entry point. Add new test files by
  importing them from it (`import './init.js'`); esbuild resolves `.js`
  to the `.ts` source.
- `init` (`src/init.ts`) is tested directly with a fake `run` and
  `prompt` in `InitEnv` and a temp folder as the project. Pass
  `print: () => {}` to keep plan output out of the TAP stream.
- `src/env.ts` builds the real `InitEnv`; `src/cli.ts` only parses flags
  and maps `InitResult.ok` to the exit code. Pack data lives in
  `src/manifest.ts`.
- Skills shared by all of a provider's packs go in `PROVIDERS[...].shared`
  in `src/manifest.ts`, not in each pack. `init` adds them when any pack
  from that provider is chosen. `--pack` choices come from `PACKS`, so a
  new pack needs no change in `src/cli.ts`.
- The `skills` CLI is resolved with
  `import.meta.resolve('skills/bin/cli.mjs')` and run with
  `process.execPath`. Never run `npx skills`.
- `PROPTEST_E2E=1 node dist/test/index.js` (after `npm test` builds it)
  runs the opt-in end-to-end tests against the real `skills` CLI and the
  network. Without it, no test touches the network.
- `test/e2e.ts` holds the main end-to-end test. Its `runCli()` keeps stdin
  open, so a CLI that waits for input times out. `run()` in
  `test/index.ts` uses `spawnSync`, which closes stdin and hides that.
- To check on macOS that the default test run stays offline, run
  `sandbox-exec -p '(version 1)(allow default)(deny network-outbound
  (remote ip))' npm test`.
- Get a source's head SHA for a pin with
  `git ls-remote https://github.com/<owner>/<repo> HEAD`.
- `scripts/test.sh` must work when run directly with `bash`, so it calls
  local tools as `npx --no-install <tool>`, not bare `tsc`/`esbuild`.
  A test re-runs it with a stripped `PATH` (guarded by
  `PROPTEST_NESTED_TEST_RUN`); keep that test last in `test/index.ts`
  because the nested run rebuilds `dist/`.
- `skills` is pinned to an exact version in `dependencies`, and a test
  enforces it. Consumers never get this package's lockfile, so a caret
  range would let them resolve an untested CLI.
- Tracker doc templates live in `src/docs-templates/`. `npm run build`
  copies them to `dist/docs-templates/`, and `init` reads them from
  `InitEnv.templatesDir`. The path is in the env because the CLI bundle
  (`dist/cli.js`) and the test bundle (`dist/test/index.js`) sit at
  different depths, so `import.meta.url` in `src/init.ts` can't find them.
- `issue-tracker.local.md`, `triage-labels.md` and `domain.md` there are
  copies of this repo's `docs/agents/` files. Change both together.
- Bundled skills live in `src/skills/`, one folder per skill, each with its
  upstream's `LICENSE`. `npm run build` copies the whole folder to
  `dist/skills/`. `src/skills/upstream.json` records the repo, commit and
  folder that the fork was taken from, and the SHA-256 of each file in that
  folder upstream. It never describes the bundled text, so an edit to a
  bundled skill does not change it.
- A pack's `bundled` list in `src/manifest.ts` names the skills that `init`
  installs from this package instead of from the pack's source. They must
  also be in the pack's `root`, `dependencies` or `extra`, because
  `packSkills()` still lists every skill of the pack.
- `InitEnv.skillsDir` is the folder that holds the bundled skills. It is in
  the env for the same reason as `templatesDir`.
- `bundlePath()` in `src/init.ts` gives the path of that folder as the
  `skills` CLI gets it. The CLI writes the path to `skills-lock.json`, so
  inside the project it is relative, with `/` on every platform. It must
  start with `./`: the CLI reads a bare `node_modules/...` as a GitHub repo.
  Outside the project it is absolute.
- Upstream text in a bundled skill keeps its em dashes and arrows and is
  exempt from this repo's doc rules. Don't reflow or restyle it, so that it
  can still be diffed against upstream.
- The text of a bundled skill has no automated tests. After changing it, do
  three checks by hand: `diff -r` against upstream at the commit in
  `upstream.json`; `siblingLinks()` from `scripts/check-pins.ts` on both
  folders, which must agree; and a cold read, where a fresh subagent gets
  only a copy of the skill folder and a made-up repository, and writes out
  the commands it would run and the passages that made it guess.
- What a campaign run does and leaves behind is described in three places:
  `src/skills/proptest-campaign/SKILL.md`, the campaign line of `ISSUE_LINES`
  in `src/agents-md.ts`, and the campaign example in `README.md`. Change them
  together.
- The fork's spec was `.scratch/campaign-fork/spec.md`. It is no longer in
  the tree. Read it with
  `git show de737da^:.scratch/campaign-fork/spec.md`.
- The summary template in the bundled `SKILL.md` is a copy of the one in the
  fork's spec, so change its headings only on purpose.
- To run the built CLI through a complete install with no network, use
  `offlineEnv()` in `test/index.ts`. It preloads a stub in place of the
  `skills` CLI. For `skills add` it writes a `SKILL.md` for each requested
  skill, for each requested agent that `getSupportedAgents()` knows.
- `offlineEnv()` also puts a stub `gh` first on `PATH`. Any test that runs
  the built CLI with `--tracker github --yes` must use it, or the run can
  create labels on a real repo with the developer's `gh` login.
- In `test/init.ts`, the fake prompt tells questions apart by the answer
  values they offer. Give a new question its own answer in `setup()`.
- The label names in `src/init.ts` (`TRIAGE_LABELS`) must match
  `src/docs-templates/triage-labels.md`. Change both together.
- Planning in `src/init.ts` stays pure: anything it needs from the disk is
  passed in through `ProjectFacts`.
- To test how the CLI passes flags to `init` without a network install,
  run it without `--yes` and compare stdout between flag sets. It prints
  only the plan, so equal output means equal answers.
- `npm run build` wipes `dist/`, so never run two test or build commands
  in one checkout at once. Lint ignores `dist/` and can run alongside.
- A pack's npm package and the platforms it has builds for live in
  `src/manifest.ts`.
- Lockfile detection is `LOCKFILES` in `src/init.ts`, in order of priority
  within one folder. `findUp()` there finds the nearest one in the project or
  a parent folder, and stops after the folder with a `.git` entry. Use it for
  any other file that is looked up in parent folders with those bounds.
- `setup()` in `test/init.ts` makes projects with no `.git` entry, so a
  search of parent folders runs to the filesystem root. To test such a
  search, use `setupWorkspace()`: its project is a subfolder of a folder
  with a `.git` entry.
- yargs boolean negation is turned off in `src/cli.ts` so that a flag
  literally named `--no-npm` works. A `--no-<flag>` form of any other flag
  does nothing unless it is declared.
- yargs turns a repeated string option into a list, even with a `string`
  type and `choices`. An option that takes one value must be rejected in the
  `.check()` in `src/cli.ts` when it arrives as a list.
- Several worktrees of this repo can be in use at once. Keep scratch scripts
  and test output inside the worktree or in a `mktemp -d` folder, never at a
  fixed path in `/tmp`.
- To test a package manager call through the built CLI, put a fake `npm`
  script first on `PATH` and combine it with `offlineEnv()`. Never let a
  test run the real one.
- In `test/init.ts`, `setup({ files: ['package.json'] })` creates files in
  the project. Without a `package.json`, no npm command is planned.
- A skill is in place for an agent only when the agent's skills folder has a
  folder of that name with a `SKILL.md` in it. `isInPlace()` in `src/init.ts`
  is the one definition, used by planning and by the check after each
  `skills add`. The folders come from `getSupportedAgents()` in the `skills`
  package. For an agent name it does not know, planning never counts a skill
  as installed, and the check skips that agent.
- A `skills add` that exits 0 but leaves a skill out fails the run. A fake
  `run` in `test/init.ts` must therefore install what it is asked for; wrap
  it with `leaveOut()` to take something away again.
- The "(installed)" mark in the prompts is looser:
  `isPackInstalled(name, exists)` from `src/manifest.ts` checks only for a
  folder in `.agents/skills`, and not the provider's `shared` skills.
- The default fake `run` in `test/init.ts` acts like a successful
  `skills add`: it writes a `SKILL.md` for each requested skill and known
  agent, under the command's `cwd`. It only records other commands. To test
  a rerun, call `init` twice on one harness. To set a project up before a
  run, use `installSkills()`; its last argument picks another agent's folder.
- To check which files `init` itself wrote, use `projectFiles()` in
  `test/init.ts`. It leaves out the folders the fake `run` installs to.
- The fake `run` and the stub in `offlineEnv()` imitate the same CLI. Change
  both together. Both install any skill from an `owner/repo@<sha>` source.
  From a local path they install a skill only when the folder, resolved
  against the command's `cwd`, has a `SKILL.md` for it. Any other source
  installs nothing, so a wrong path fails the run.
- In `test/init.ts`, `skillsDir` is `dist/skills`, which is outside the temp
  project. Use `bundleInside()` for a bundle in the project, and
  `fromBundle()` to find the commands that install from it.
- To run the CLI as installed in a project, use `installPackage()` in
  `test/e2e.ts`. It copies the package, because node resolves a link to the
  real folder, which is outside of the project.
- A new export used from the `skills` package must be added to the stub in
  `cliWithStubSkills()` in `test/index.ts` too.
- A new step kind in `src/init.ts` must work with `hasWork()`, and the first
  line of its `describe()` must name the step. The report printed after a
  failed command uses both, and so do `finished` and `remaining` in
  `InitResult`.
- For a quick loop, run `npm run build` once, then bundle `test/init.ts`
  alone with the esbuild flags from `scripts/test.sh` and
  `--outfile=dist/test/init.js`, and run it with node.
- `npm run check-pins` fetches every source at its pin. It fails when a
  skill named in `src/manifest.ts` (by a pack or a provider's `shared`) is
  missing there, when a root skill's links differ from its `dependencies`
  and `ignoredLinks`, or when upstream's copy of the forked folder differs
  from `src/skills/upstream.json`. A bundled root skill's links are read
  from `src/skills/`, any other's from the source at the pin.
  `npm run bump-pins` first moves every pin to its source's head commit;
  the new pins stay in the file even when the check then fails. Both use
  the network, so they are not part of `npm test`.
- When `check-pins` reports a changed forked folder, diff that folder
  upstream between the record's `sha` and the pin, and bring what is wanted
  into the bundled skill. Then set `sha` in `upstream.json` to the pin and
  update `files` with the hashes the check printed. If the folder moved,
  change `path` too.
- Sources keep their skills in different places: under `skills/`, or at the
  root of the repo (`antithesishq/antithesis-skills`). A skill exists in a
  source when either place has a folder of that name with a `SKILL.md`.
- `UPSTREAM` in `test/check-pins.ts` is a fake of every source, written out
  by hand. A skill added to `src/manifest.ts` must be added there too.
  `runScript()` writes a record that matches the fake's forked folder, so
  the tests don't depend on the real `upstream.json`.
- Files in `scripts/*.ts` are run by node directly, with no build. Their
  local imports must end in `.ts`, and so must those of any `src/` file
  they load. `src/manifest.ts` therefore has to stay free of `.js` imports
  and of TypeScript syntax that node can't strip, such as enums.
- `bump-pins` rewrites pins by matching a `repo: '...'` line followed by a
  `sha: '...'` line, so keep that order and quoting in `SOURCES`.
- A `BinaryPack` in `src/manifest.ts` (bombadil) has no skill list: its npm
  package's binary installs the skills. Narrow with `isBinaryPack()` before
  using `packSkills()`. `packBlocker(name, facts)` says why a pack is
  disabled, and `isBombadilInstalled()` replaces `isPackInstalled()` for it
  in the prompts.
- A binary pack is in use when it is not disabled and its npm package is
  listed in `package.json` or added by this run. `plan()` decides on the
  package from `package.json` alone (`isListed()`), and on `skill setup`
  from the separate fact `bombadilSkills`. Don't merge the two: a listed
  package is set up again, but never added again without `--force`.
- `bombadil skill status` exits 0 even when skills are missing, and reports
  on the home folder unless `--project` is passed. Its `--json` states are
  `current`, `outdated`, `missing`, and `foreign` (a skill of the same name
  that bombadil did not install, which makes `skill setup` exit 1).
- `binaryArgs()` in `src/init.ts` gives the node arguments that run a binary
  pack's binary. Use it for every call of the binary. Normally the script is
  in the nearest `node_modules`, searching parent folders. When `findUp()`
  finds a Yarn loader (`.pnp.cjs` or `.pnp.js`), a child node with the loader
  preloaded resolves the script, and the binary runs with the loader
  preloaded too. Never call the loader's API: it differs between Yarn
  versions. `binaryArgs()` must run after the package manager, which can
  write the loader and move the package. It throws when the loader can't
  resolve the script, and `init` reports that as a failed step.
- Code that node runs with a Yarn loader preloaded must require node's modules
  by their plain names. Yarn Classic's `.pnp.js` rejects the `node:` prefix.
- Yarn 2 and later respect a package's `exports`, and bombadil 0.9.0 leaves
  its script out of them. It also can't run from Yarn's zip cache, so there
  `init` only reports it and points to `nodeLinker: node-modules`.
- To try the CLI against a real Plug'n'Play loader, stub the `skills` CLI with
  a CommonJS `--require` preload. With `--import`, as in `offlineEnv()`, a
  script run through Yarn Classic's real loader exits 0 and does nothing.
- To test the bombadil binary through the built CLI, use
  `checkBombadilSetup()` in `test/index.ts` with `fakeNpm()` or
  `fakeYarn()`. The fake yarn keeps bombadil outside `node_modules` and
  writes a loader that maps to it. The fake loader copies how the real ones
  reject requests. Keep it that way, or the tests pass while the feature
  fails.
- To run the built suite as another platform, preload a file that overrides
  `process.arch`. `offlineEnv()` replaces `NODE_OPTIONS`, so the preload must
  also add itself to the environment of the CLI that the tests spawn.
- "Skills only" is planned again with `noNpm: true` after consent, so put
  skills-only rules in `plan()`, not in the executor loop of `init`.
  "Skills only" still runs the setup of a binary pack that is listed.
- A new fact in `InitEnv` needs a real version in `src/env.ts` and a default
  in `setup()` in `test/init.ts`. Facts are only looked up when a chosen
  answer needs them.
- This repo's folder name can contain a pack's name, so tests that spot a
  command by its path should match the scoped npm name instead.
- The text of the generated `AGENTS.md` section, and what each pack adds to
  it, lives in `src/agents-md.ts`. A new pack may need a line in
  `ISSUE_LINES` or `HANDOFFS` there. Changing the marker strings would leave
  a second section in projects that already have one.
- For a file the developer also writes in, plan an `edit-file` step with
  `editStep()` in `src/init.ts`. Its `edit` function maps the current text to
  the new text and must be idempotent, because planning runs it to decide
  whether to skip the file, and the executor runs it again to write.
- The agent files (`AGENTS.md`, `CLAUDE.md`) are planned only when a pack is
  in use, which is `used` in `plan()`. Otherwise a note says they are
  skipped. To test a rule for such runs, loop over `UNUSED_RUNS` in
  `test/init.ts`, which has a project for each way bombadil can't be used.
- The selection questions live in `selectAnswers()` in `src/prompts.ts`,
  tested in `test/prompts.ts` with a fake `prompt`. The CLI calls it, then
  `init`. A new pack needs a label in `PACK_LABELS` there.
- `PromptFn` takes a `select`, `checkbox` or `confirm` question and returns
  a string, a list or a boolean to match. Name the value type at the call,
  as in `env.prompt<SelectQuestion<Tracker>>(...)`, or it widens to string.
- The mapping onto `@inquirer/prompts` in `src/env.ts` has no test, so keep
  it thin. To check it, drive the built CLI through a terminal with
  `expect` in a temp folder, and answer "Cancel" at the last question.
- `README.md` documents every `init` flag, each pack's skills and the
  supported platforms. Update it when `src/cli.ts` or `src/manifest.ts`
  changes them, and run `npm run toc` after changing a heading.
- Docs and printed text name the command as `npx proptest`, after the
  `bin` field in `package.json`. The README has the developer install the
  package first, so npx runs the local bin. Without the package installed,
  npx looks up the unscoped npm name `proptest`, which belongs to an
  unrelated package. The CLI's `scriptName` is `proptest` too.
- The unchanged upstream copy of the forked skill is in this repo's history,
  in the commit that first added `src/skills/proptest-campaign/`. When its
  hashes equal `src/skills/upstream.json`, `git archive <commit>
  src/skills/proptest-campaign` into a `mktemp -d` folder gives the upstream
  side of the diff with no network.
- For a cold read, copy the skill folder to a `mktemp -d` folder and copy it
  again after each edit. Give the reader a scenario that exercises the
  passage that was changed.
- In a cold read, ask the reader for at most eight guessed passages, most
  consequential first. Rewrite only those where a wrong guess would break the
  spec, and check that the rewrite does not refer to something decided later.
- Whatever a campaign run commits to the developer's repository (suites,
  the summary, the copied reports) must not reveal a `maintainer` item. The
  ledger, `invariants/`, `cases/` and `reviews/` describe those items too, so
  a rule in the skill about a subagent that reads them must say so, not only
  name `out/maintainer/`.
- An item's bucket is the folder its report is in, `out/<bucket>/<slug>.md`.
  The ledger and `cases/` are copies of that. A passage in the skill that
  moves an item between buckets must update them, and a subagent that needs
  the bucket must be given `out/`.
- A cold-read scenario for the whole run needs a finding in each bucket, and
  suite properties tied to the `discussion` and the `maintainer` finding.
  Otherwise the suite preparation in section 4 is not exercised. Use the
  same scenario in every round, so the rounds can be compared.
- A cold read can agree with the spec and still list guesses. Rewrite a
  guessed passage only in the fork's own text. Record guesses about
  upstream's text in the ticket for the change.
