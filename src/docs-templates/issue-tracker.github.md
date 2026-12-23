# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for
every operation. Run it inside the clone, so that it infers the repo from
the git remote.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body-file <file>`.
  Writing the body to a file first avoids quoting problems.
- **Read an issue**: `gh issue view <number> --comments`
- **List issues**: `gh issue list --state open --label "..."`, adding
  `--json number,title,body,labels` when the output will be parsed
- **Comment on an issue**:
  `gh issue comment <number> --body-file <file>`
- **Apply or remove a label**:
  `gh issue edit <number> --add-label "..."` or `--remove-label "..."`
- **Close an issue**: `gh issue close <number> --comment "..."`
- The spec for a feature is one issue. Each implementation ticket is its
  own issue, never a single combined issue, and its body links the spec
  issue as `#<number>`.
- Triage state is recorded as a label (see `triage-labels.md` for the
  label strings). An issue has one triage label at a time, so remove the
  old one when applying a new one.
- Dependencies are recorded as a `**Blocked by:**` line near the top of
  the issue body, listing the issues that must be closed first, or
  `None`. Create the blocking issues first, so that their numbers exist.
  Example: `**Blocked by:** #12, #15`
- Comments and conversation history are issue comments. Do not append
  them to the issue body.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`. The user will normally pass the
issue number or URL directly.

## Tickets are executed within hours, not weeks

Tickets in this tracker are run by an autonomous agent shortly
after they are written, with a fixed time budget and no
interview. This changes one upstream rule:

- Do include the file paths, module names, and exported symbols
  the ticket touches. Put them on a `**Touches:**` line directly
  under `**Blocked by:**`. The "avoid specific file paths" guidance
  in `to-tickets` exists for long-lived human trackers and does not
  apply here.
- Keep the `- [ ]` acceptance criteria phrased as observable
  behavior. The agent writes one failing test per criterion, so
  each criterion should be testable at a seam named in the spec's
  Testing Decisions.
