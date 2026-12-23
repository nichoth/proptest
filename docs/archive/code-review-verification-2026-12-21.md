# Code review verification, 2026-12-21

Nine findings were verified and one was refuted as written. This report
covers all ten findings in the original review at commit `693b000` on
branch `wip`.

This is a record of that commit. Findings 1 to 9 have been fixed since.
Finding 10 was refuted, and the docs use the bare name, `npx proptest`,
after the install step. The line numbers in the links below are those
of `693b000`, not of the current files. The review itself is no longer in the tree. Read it with
`git show 19f19e8^:docs/code-review-2026-12-21.md`.

The default `npm test` run passed all 515 assertions on Apple silicon.
The checks below used temporary projects, local fixtures, and cached
package data. No upstream pins were changed.

## 1. Workspace packages install with npm

**Verified.** With a pnpm, Yarn, or Bun lockfile present only at the
workspace root, the built CLI invoked
`npm install --save-dev @hegeldev/hegel` from the child package. A stub
recorded the command. The package manager lookup reads lockfiles only in
the directory where `init` runs, so the effects of running npm depend on
the workspace configuration. [Package manager selection][manager]

## 2. Repeating `--tracker` crashes after the skills step

**Verified.** The built CLI accepted `--tracker local --tracker github`,
invoked the stubbed skills command, then exited 1 with `ENOENT` for
`issue-tracker.local,github.md`. It planned no GitHub label step. The
array also fails the tracker-name lookup used to render `AGENTS.md`,
although this run stopped before writing that file.
[Tracker option][tracker] · [Section rendering][section-rendering]

## 3. A rerun reinstalls Bombadil's npm package

**Verified.** With Bombadil pinned to `0.9.0` in `dependencies` and its
skills reported missing, the built CLI invoked the stubbed
`npm install --save-dev @antithesishq/bombadil` before running setup. A
separate npm run using the cached tarball confirmed that `--save-dev`
moves the entry to `devDependencies` and replaces the previous specifier.
That run used a local tarball, so it did not measure which range npm
would select from the registry. [Install planning][npm-installs]

## 4. A blocked pack can leave a heading-only `AGENTS.md` section

**Verified with a qualification.** A Bombadil-only run in a project
without `package.json` created a heading-only section. The same run
replaced an existing useful section, and selecting Claude Code wrote
the `CLAUDE.md` import. The rendered section can still contain tracker
instructions or notes for an existing research skill when no pack is
in use. [Section planning][section-planning]

## 5. Skills-only can skip an installed Bombadil binary

**Verified.** With Bombadil installed and its Codex skills current,
adding Claude Code through either `--no-npm` or the interactive
**Skills only** choice skipped setup and the research step. The run
also removed Bombadil from the managed `AGENTS.md` section. The plan
requires the skills to be in place for every selected Bombadil agent
before it keeps the pack in skills-only mode.
[Skills-only planning][skills-only]

## 6. Bombadil setup fails in Yarn Plug'n'Play projects

**Verified.** Yarn Classic 1.22.15 installed Bombadil 0.9.0 from a
cached tarball into a real Plug'n'Play project. Yarn's loader resolved
the launcher, and the resolved launcher ran `skill status`. The CLI
tried the literal project `node_modules` path and failed with
`MODULE_NOT_FOUND`. A rerun repeated the add and failed the same way.
[Binary lookup][binary] · [Yarn Plug'n'Play documentation][pnp]

## 7. `init` can report success with a requested skill missing

**Verified with a correction.** The real `skills` 1.12.1 CLI installed
three of four requested Praxis skills from a local source fixture.
`init` wrote `AGENTS.md` and exited 0. On rerun it requested only
`write-plans` and exited 1. A forced install also exited 0 when
`write-plans` conflicted with a directory containing nested skills.
In that case, `skills` did print a warning. Checking only for the
directory would count the category as installed, so an installation
check needs to verify the skill's `SKILL.md` or use an equivalent
check. [Planning check][installed] · [Executor][executor]

## 8. `bump-pins` moves two pins that the checker never fetches

**Verified.** With simulated upstream heads, the real checker rewrote
all three pins in a copy of the manifest, fetched only
`inanna-malick/agent-skills`, and passed with `write-plans` absent.
The check reads the two root skills and compares their links with the
manifest. It does not verify that the linked targets, extra skills, or
skills from the other pinned sources exist. [Pin checker][pins]

## 9. A CLI test fails on platforms without a Hegel build

**Verified.** Running the built test suite with Node reporting
`darwin-x64` reproduced the failure. The CLI exited successfully after
skipping the Hegel package install, and the test then raised `ENOENT`
when it tried to read `npm-args.txt`. The architecture was simulated on
Apple silicon. [Hegel CLI test][hegel-test]

## 10. `npx proptest init` runs an unrelated npm package

**Refuted as written.** With no local `proptest` executable, npm can
resolve the unrelated unscoped name. The cached registry metadata
identifies `proptest@0.0.4` as a different package with no executable
declared. In an isolated offline project with that manifest, `npx`
exited 1 with `could not determine executable to run`. The name
collision is real, but the named release does not run in this scenario.
[README example][readme] · [npm executable resolution][npm-exec]

[manager]: ../src/init.ts#L311
[tracker]: ../src/cli.ts#L25
[section-rendering]: ../src/agents-md.ts#L53
[npm-installs]: ../src/init.ts#L334
[section-planning]: ../src/init.ts#L455
[skills-only]: ../src/init.ts#L431
[binary]: ../src/init.ts#L503
[pnp]: https://classic.yarnpkg.com/en/docs/pnp/getting-started
[installed]: ../src/init.ts#L473
[executor]: ../src/init.ts#L879
[pins]: ../scripts/check-pins.ts#L114
[hegel-test]: ../test/index.ts#L160
[readme]: ../README.md#L43
[npm-exec]: https://docs.npmjs.com/cli/v11/commands/npm-exec/#description
