/**
 * The section `init` keeps in a project's `AGENTS.md`. Everything here is
 * pure text handling; `init` does the reading and writing.
 */
import type { PackName } from './manifest.js'
import type { Tracker } from './init.js'

const START = '<!-- proptest:start -->'
const END = '<!-- proptest:end -->'

export interface SectionFacts {
    tracker:Tracker;
    /** Packs that are in use. Leaves out disabled and skipped ones. */
    packs:PackName[];
    /** Whether antithesis-research is installed */
    research:boolean;
}

const TRACKER_NAMES:Record<Exclude<Tracker, 'none'>, string> = {
    local: 'local markdown files under `.scratch/`',
    github: 'GitHub issues',
}

/** Where each pack's output goes: the issue tracker, or a summary. */
const ISSUE_LINES:Partial<Record<PackName, string>> = {
    campaign: 'proptest-campaign: a run ends with a summary of its tests ' +
        'and open items under `.scratch/proptest-campaign-<id>/`.',
    praxis: 'proptest-praxis: each confirmed failing property or report ' +
        'finding becomes one issue.',
    bombadil: 'bombadil: each property violation becomes one issue. Link ' +
        'the saved trace in it.',
}

const RESEARCH_NOTES = '`/antithesis-research`: when it finishes, do not ' +
    'continue to `/antithesis workload`. Skip its deployment topology and ' +
    'Antithesis SDK steps. `snouty` is not installed, so `snouty docs` ' +
    'lookups will fail. Skip them too.'

/** What to do with the research, for each pack that can use it. */
const HANDOFFS:Partial<Record<PackName, string>> = {
    hegel: 'Turn the properties in ' +
        '`antithesis/scratchbook/property-catalog.md` into hegel tests ' +
        'with `/hegel`.',
    bombadil: 'Turn the UI-observable properties in ' +
        '`antithesis/scratchbook/property-catalog.md` into bombadil ' +
        'specifications.',
}

function linesFor (
    packs:PackName[],
    lines:Partial<Record<PackName, string>>
):string[] {
    return packs.flatMap(name => lines[name] ?? [])
}

/** The marked section, markers included, with no newline at the end. */
export function renderSection (
    { tracker, packs, research }:SectionFacts
):string {
    const items = [
        ...(tracker === 'none' ? [] : [
            `Issues are tracked as ${TRACKER_NAMES[tracker]}. See ` +
                '`docs/agents/issue-tracker.md`.',
            'Triage labels are described in ' +
                '`docs/agents/triage-labels.md`.',
        ]),
        ...linesFor(packs, ISSUE_LINES),
        ...(research ?
            [[RESEARCH_NOTES, ...linesFor(packs, HANDOFFS)].join(' ')] :
            []),
    ]
    return [
        START,
        '## Property testing',
        '',
        ...items.map(item => `- ${item}`),
        END,
    ].join('\n')
}

/** Add a block of text at the end, one blank line after what is there. */
function append (text:string, block:string):string {
    if (!text) return `${block}\n`
    const gap = text.endsWith('\n') ? '\n' : '\n\n'
    return `${text}${gap}${block}\n`
}

/**
 * Put the marked section into the text of an `AGENTS.md`, in place of the
 * one that is there. If a marker was deleted, there is no telling where
 * the old section ends, so its text is kept, the marker left over is
 * dropped, and the new section goes at the end.
 */
export function putSection (text:string, section:string):string {
    const end = text.indexOf(END)
    const start = end < 0 ? -1 : text.lastIndexOf(START, end)
    if (start < 0) {
        const rest = text.replaceAll(START, '').replaceAll(END, '')
        return append(rest, section)
    }
    return text.slice(0, start) + section + text.slice(end + END.length)
}

/**
 * Make sure the text of a `CLAUDE.md` has a line that imports `AGENTS.md`,
 * which Claude Code does not read by itself.
 */
export function importAgentsMd (text:string):string {
    return /^@AGENTS\.md\s*$/m.test(text) ? text : append(text, '@AGENTS.md')
}
