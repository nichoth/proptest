import { test } from '@substrate-system/tapzero'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getSupportedAgents } from 'skills'
import {
    init,
    type InitAnswers,
    type InitEnv,
    type Command,
    type PromptFn,
    type Question,
    type SelectQuestion,
} from '../src/init.js'
import {
    isPackInstalled,
    packBlocker,
    type SkillPackName,
} from '../src/manifest.js'

// The skills CLI bin, resolved the way Node resolves it from this package.
const skillsBin = fileURLToPath(import.meta.resolve('skills/bin/cli.mjs'))

// Compiled to dist/test/index.js, so the package root is two levels up.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The built copy of the skills that ship in this package. */
const bundledDir = join(root, 'dist', 'skills')

/** A doc template as written in the source tree, not the built copy. */
function template (name:string):string {
    return readFileSync(join(root, 'src', 'docs-templates', name), 'utf8')
}

interface Harness {
    dir:string;
    calls:Command[];
    prompts:number;
    /** Every question passed to the prompt function */
    questions:SelectQuestion[];
    env:InitEnv;
}

/** Told apart from the consent question by the answers it offers. */
function isLabelsQuestion (question:Question):boolean {
    return question.kind === 'select' &&
        question.choices.some(c => c.value === 'create')
}

/** Whether a command runs the `skills` bin with `add`. */
function isSkillsAdd ({ args }:Command):boolean {
    return args[0] === skillsBin && args[1] === 'add'
}

function setup (opts:{
    consent?:string;
    isTTY?:boolean;
    /** The answer to the GitHub labels confirmation */
    labels?:'create'|'skip';
    ghReady?:boolean;
    platform?:NodeJS.Platform;
    arch?:string;
    /** Names of files to create in the project folder */
    files?:string[];
    /** What `bombadil skill status` prints. Leave out if it can't run. */
    bombadilStatus?:string;
    hasBrowser?:boolean;
} = {}):Harness {
    const dir = mkdtempSync(join(tmpdir(), 'proptest-init-'))
    for (const file of opts.files ?? []) {
        writeFileSync(join(dir, file), file === 'package.json' ? '{}' : '')
    }
    const h:Harness = {
        dir,
        calls: [],
        prompts: 0,
        questions: [],
        env: {
            platform: opts.platform ?? 'linux',
            arch: opts.arch ?? 'x64',
            isTTY: opts.isTTY ?? true,
            run: async (cmd) => {
                h.calls.push(cmd)
                if (isSkillsAdd(cmd)) installRequested(cmd)
                return { code: 0 }
            },
            // `init` itself only asks select questions.
            prompt: (async (question:SelectQuestion) => {
                h.prompts++
                h.questions.push(question)
                return isLabelsQuestion(question) ?
                    opts.labels ?? 'skip' :
                    opts.consent ?? 'everything'
            }) as PromptFn,
            ghReady: async () => opts.ghReady ?? false,
            bombadilStatus: async () => opts.bombadilStatus,
            hasBrowser: () => opts.hasBrowser ?? true,
            print: () => {},
            templatesDir: join(root, 'dist', 'docs-templates'),
            // Outside the project. See `bundleInside` for the usual case.
            skillsDir: bundledDir,
        }
    }
    return h
}

async function go (h:Harness, answers:InitAnswers) {
    return init(answers, h.dir, h.env)
}

test('praxis with consent runs one command: node + skills bin', async t => {
    const h = setup({ consent: 'everything' })
    const res = await go(h, { pack: ['praxis'] })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 1, 'should run exactly one command')
    t.equal(h.calls[0].cmd, process.execPath, 'should run the current node')
    t.equal(h.calls[0].args[0], skillsBin,
        'should run the skills bin from this package')
})

/** Values given after each occurrence of `flag`. */
function flagValues (args:string[], flag:string):string[] {
    return args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))
}

/** Every skill named by the commands, sorted. */
function namedSkills (calls:Command[]):string[] {
    return calls.flatMap(c => flagValues(c.args, '--skill')).sort()
}

test('praxis adds the pinned source and names exactly its skills', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    const args = h.calls[0].args.slice(1)
    t.equal(args[0], 'add', 'should be an add command')
    t.ok(/^inanna-malick\/agent-skills@[0-9a-f]{40}$/.test(args[1]),
        'should name the source pinned to a full 40-character SHA')
    t.deepEqual(flagValues(args, '--skill').sort(), [
        'mutation-challenger',
        'proptest-praxis',
        'root-and-branch',
        'write-plans',
    ], 'should name the praxis skills and no others')
})

const campaignSkills = [
    'mutation-challenger',
    'proptest-campaign',
    'proptest-praxis',
    'root-and-branch',
    'write-agent-prompts',
    'write-plans',
    'write-reports',
]

/** The campaign skills that still come from the pinned source. */
const pinnedCampaignSkills = campaignSkills
    .filter(skill => skill !== 'proptest-campaign')

/** The commands that install from the folder of bundled skills. */
function fromBundle (calls:Command[], dir = bundledDir):Command[] {
    return calls.filter(cmd => {
        return isSkillsAdd(cmd) && resolve(cmd.cwd, cmd.args[2]) === dir
    })
}

test('campaign takes its root skill from the bundle, the rest from the pin',
    async t => {
        const h = setup()
        const res = await go(h, { pack: ['campaign'] })
        t.ok(res.ok, 'should succeed')
        t.equal(h.calls.length, 2, 'should run one command per origin')

        const pinned = fromRepo(h.calls, 'inanna-malick/agent-skills')
        t.ok(/@[0-9a-f]{40}$/.test(pinned.args[2]),
            'should pin the source to a full 40-character SHA')
        t.deepEqual(flagValues(pinned.args, '--skill').sort(),
            pinnedCampaignSkills, 'should not take the root from the source')

        const bundled = fromBundle(h.calls)
        t.equal(bundled.length, 1, 'should install from the bundle once')
        t.deepEqual(flagValues(bundled[0]?.args ?? [], '--skill'),
            ['proptest-campaign'], 'should take only the root from it')
        t.deepEqual(skillsIn(h), campaignSkills,
            'should install every skill of the pack')
    })

test('praxis alone installs nothing from the bundle', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    t.equal(h.calls.length, 1, 'should run one command')
    t.equal(fromBundle(h.calls).length, 0, 'should not use the bundle')
})

test('praxis and campaign together mean campaign', async t => {
    const alone = setup()
    await go(alone, { pack: ['campaign'] })
    const expected = alone.calls.map(c => c.args)

    const orders:InitAnswers['pack'][] = [
        ['praxis', 'campaign'],
        ['campaign', 'praxis'],
    ]
    for (const pack of orders) {
        const h = setup()
        await go(h, { pack })
        t.deepEqual(h.calls.map(c => c.args), expected,
            `${pack?.join(' + ')} should run the campaign command`)
    }
})

test('a pack given twice names each skill once', async t => {
    const h = setup()
    await go(h, { pack: ['campaign', 'campaign'] })
    t.equal(h.calls.length, 2, 'should run one command per origin')
    t.deepEqual(namedSkills(h.calls), campaignSkills,
        'should not repeat a skill')
})

test('the skills command passes the fixed install flags', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    const args = h.calls[0].args
    t.ok(args.includes('-y'), 'should pass -y')
    t.ok(args.includes('--no-telemetry'), 'should pass --no-telemetry')
    t.ok(args.includes('--no-gitignore'), 'should pass --no-gitignore')
})

/** The agents named by each command, sorted. */
function agentsPerCommand (h:Harness):string[][] {
    return h.calls.map(c => flagValues(c.args, '-a').sort())
}

test('with no agent given, skills install for universal only', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    t.deepEqual(agentsPerCommand(h), [['universal']],
        'should name universal and no other agent')
})

test('agent claude-code installs for universal and claude-code', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'], agent: ['claude-code'] })
    t.deepEqual(agentsPerCommand(h), [['claude-code', 'universal']],
        'should name both agents')
})

test('an unknown agent name is passed through unchanged', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'], agent: ['cursor'] })
    t.deepEqual(agentsPerCommand(h), [['cursor', 'universal']],
        'should name cursor as given, alongside universal')
})

test('an agent given more than once is named once', async t => {
    const h = setup()
    await go(h, {
        pack: ['praxis'],
        agent: ['universal', 'cursor', 'cursor'],
    })
    t.deepEqual(agentsPerCommand(h), [['cursor', 'universal']],
        'should not repeat universal or cursor')
})

test('no command is npx', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    t.ok(h.calls.length > 0, 'should run something')
    t.ok(h.calls.every(c => !/(^|\/)npx(\.cmd)?$/.test(c.cmd) &&
        c.args.every(a => !/(^|\/)npx(-cli\.js)?$/.test(a))),
    'should never run npx')
})

test('with --yes the prompt is never called and the command runs',
    async t => {
        const h = setup({ consent: 'cancel' })
        const res = await go(h, { pack: ['praxis'], yes: true })
        t.equal(h.prompts, 0, 'should not prompt')
        t.equal(h.calls.length, 1, 'should run the command')
        t.ok(res.ok, 'should succeed')
    })

test('consent "cancel" runs nothing, changes nothing, succeeds',
    async t => {
        const h = setup({ consent: 'cancel' })
        const before = readdirSync(h.dir, { recursive: true })
        const res = await go(h, { pack: ['praxis'] })
        t.equal(h.prompts, 1, 'should ask for consent')
        t.equal(h.calls.length, 0, 'should run nothing')
        t.deepEqual(readdirSync(h.dir, { recursive: true }), before,
            'should leave the project folder unchanged')
        t.ok(res.ok, 'should succeed')
    })

test('not a TTY and no --yes: no prompt, nothing run, failure',
    async t => {
        const h = setup({ isTTY: false, consent: 'everything' })
        const res = await go(h, { pack: ['praxis'] })
        t.equal(h.prompts, 0, 'should not prompt')
        t.equal(h.calls.length, 0, 'should run nothing')
        t.ok(!res.ok, 'should fail')
    })

test('not a TTY and no pack: nothing run, failure', async t => {
    const h = setup({ isTTY: false })
    const res = await go(h, { yes: true })
    t.equal(h.calls.length, 0, 'should run nothing')
    t.ok(!res.ok, 'should fail')
})

const TRACKER_DOCS = ['domain.md', 'issue-tracker.md', 'triage-labels.md']

function docPath (h:Harness, name:string):string {
    return join(h.dir, 'docs', 'agents', name)
}

function readDoc (h:Harness, name:string):string {
    return readFileSync(docPath(h, name), 'utf8')
}

test('tracker local writes the three convention docs', async t => {
    const h = setup()
    const res = await go(h, { pack: ['praxis'], tracker: 'local' })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
        TRACKER_DOCS, 'should write the three docs and nothing else')
    t.equal(readDoc(h, 'issue-tracker.md'),
        template('issue-tracker.local.md'),
        'should use the local version of the issue tracker doc')
    t.equal(readDoc(h, 'triage-labels.md'), template('triage-labels.md'),
        'should write the triage labels template')
    t.equal(readDoc(h, 'domain.md'), template('domain.md'),
        'should write the domain template')
})

test('tracker github writes the GitHub issue tracker doc', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'], tracker: 'github' })
    t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
        TRACKER_DOCS, 'should write the same three paths')
    const doc = readDoc(h, 'issue-tracker.md')
    t.equal(doc, template('issue-tracker.github.md'),
        'should use the GitHub version of the issue tracker doc')
    t.ok(doc !== template('issue-tracker.local.md'),
        'should not be the local version')
})

test('tracker none, or no tracker, writes no docs', async t => {
    for (const tracker of ['none', undefined] as const) {
        const h = setup()
        const res = await go(h, { pack: ['praxis'], tracker })
        t.ok(res.ok, 'should succeed')
        t.ok(!existsSync(join(h.dir, 'docs', 'agents')),
            `should create nothing with tracker ${tracker}`)
    }
})

/** Put a file with non-template content, and odd bytes, in the project. */
const CUSTOM = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a, 0xff])
function writeCustomDoc (h:Harness, name:string) {
    mkdirSync(dirname(docPath(h, name)), { recursive: true })
    writeFileSync(docPath(h, name), CUSTOM)
}

test('an existing doc is left alone and the others are written',
    async t => {
        for (const existing of TRACKER_DOCS) {
            const h = setup()
            writeCustomDoc(h, existing)
            const res = await go(h, { pack: ['praxis'], tracker: 'local' })
            t.ok(res.ok, 'should succeed')
            t.ok(readFileSync(docPath(h, existing)).equals(CUSTOM),
                `should not change ${existing}`)
            t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
                TRACKER_DOCS, 'should write the missing docs')
        }
    })

test('the docs are written after every command was requested',
    async t => {
        const h = setup()
        const docsSeen:boolean[] = []
        const run = h.env.run
        h.env.run = async (cmd) => {
            docsSeen.push(existsSync(join(h.dir, 'docs')))
            return run(cmd)
        }
        await go(h, { pack: ['praxis'], tracker: 'local' })
        t.ok(docsSeen.length > 0, 'should run a command')
        t.ok(docsSeen.every(seen => !seen),
            'should have written no docs while commands were running')
        t.ok(existsSync(docPath(h, 'domain.md')),
            'should write the docs afterwards')
    })

test('no docs are written on cancel, or non-TTY without --yes',
    async t => {
        for (const opts of [
            { consent: 'cancel' },
            { consent: 'everything', isTTY: false },
        ]) {
            const h = setup(opts)
            await go(h, { pack: ['praxis'], tracker: 'local' })
            t.deepEqual(readdirSync(h.dir), [],
                'should leave the project folder empty')
        }
    })

test('--force overwrites an existing doc with the template', async t => {
    const h = setup()
    for (const name of TRACKER_DOCS) writeCustomDoc(h, name)
    await go(h, { pack: ['praxis'], tracker: 'local', force: true })
    t.equal(readDoc(h, 'issue-tracker.md'),
        template('issue-tracker.local.md'),
        'should overwrite the issue tracker doc')
    t.equal(readDoc(h, 'triage-labels.md'), template('triage-labels.md'),
        'should overwrite the triage labels doc')
    t.equal(readDoc(h, 'domain.md'), template('domain.md'),
        'should overwrite the domain doc')
})

test('consent "skills only" still writes the docs', async t => {
    const h = setup({ consent: 'skills-only' })
    const res = await go(h, { pack: ['praxis'], tracker: 'local' })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 1, 'should install the skills')
    t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
        TRACKER_DOCS, 'should write the docs')
})

/** The `owner/repo@ref` each `skills add` command installs from. */
function sources (calls:Command[]):string[] {
    return calls.map(c => c.args[c.args.indexOf('add') + 1])
}

/** The one command that installs from `repo`. */
function fromRepo (calls:Command[], repo:string):Command {
    const found = calls.filter((_, i) => {
        return sources(calls)[i].split('@')[0] === repo
    })
    if (found.length !== 1) {
        throw new Error(`${found.length} commands install from ${repo}`)
    }
    return found[0]
}

test('hegel adds its own skills and antithesis-research', async t => {
    const h = setup()
    const res = await go(h, { pack: ['hegel'] })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 2, 'should run one command per source')

    const hegel = fromRepo(h.calls, 'hegeldev/hegel-skill')
    t.deepEqual(flagValues(hegel.args, '--skill').sort(),
        ['hegel', 'hegel-review'],
        'should name the hegel skills and no others')

    const research = fromRepo(h.calls, 'antithesishq/antithesis-skills')
    t.deepEqual(flagValues(research.args, '--skill'),
        ['antithesis-research'],
        'should name only antithesis-research')
})

test('hegel sources are pinned to full commit SHAs', async t => {
    const h = setup()
    await go(h, { pack: ['hegel'] })
    t.equal(h.calls.length, 2, 'should run both commands')
    for (const source of sources(h.calls)) {
        t.ok(/^[^@]+@[0-9a-f]{40}$/.test(source),
            `should pin a full 40-character SHA, got ${source}`)
    }
})

test('praxis and hegel together run one command per source', async t => {
    const h = setup()
    await go(h, { pack: ['praxis', 'hegel'] })
    t.deepEqual(sources(h.calls).map(s => s.split('@')[0]).sort(), [
        'antithesishq/antithesis-skills',
        'hegeldev/hegel-skill',
        'inanna-malick/agent-skills',
    ], 'should install from each source once')
})

test('praxis alone does not install antithesis-research', async t => {
    const h = setup()
    await go(h, { pack: ['praxis'] })
    t.equal(h.calls.length, 1, 'should run only the praxis command')
    t.ok(!h.calls.some(c => c.args.includes('antithesis-research')),
        'should not name antithesis-research')
})

test('every source gets the same agent and safety flags', async t => {
    const h = setup()
    await go(h, { pack: ['praxis', 'hegel'] })
    t.equal(h.calls.length, 3, 'should run three commands')
    for (const { args } of h.calls) {
        const source = args[args.indexOf('add') + 1]
        t.deepEqual(flagValues(args, '-a'), ['universal'],
            `should install ${source} for the universal agent`)
        for (const flag of ['-y', '--no-telemetry', '--no-gitignore']) {
            t.ok(args.includes(flag), `should pass ${flag} for ${source}`)
        }
    }
})

test('consent "cancel" runs none of the hegel commands', async t => {
    const h = setup({ consent: 'cancel' })
    const res = await go(h, { pack: ['hegel'] })
    t.equal(h.prompts, 1, 'should ask for consent')
    t.equal(h.calls.length, 0, 'should run nothing')
    t.ok(res.ok, 'should succeed')
})

const TRIAGE_LABELS = [
    'needs-info',
    'needs-triage',
    'ready-for-agent',
    'ready-for-human',
    'wontfix',
]

function ghCalls (h:Harness):Command[] {
    return h.calls.filter(c => c.cmd === 'gh')
}

/** The label each `gh label create` command names, sorted. */
function createdLabels (h:Harness):string[] {
    return ghCalls(h).map(({ args }) => {
        if (args[0] !== 'label' || args[1] !== 'create') {
            throw new Error(`unexpected gh command: ${args.join(' ')}`)
        }
        return args[2]
    }).sort()
}

test('tracker github creates the triage labels when confirmed',
    async t => {
        const h = setup({ ghReady: true, labels: 'create' })
        const res = await go(h, { pack: ['praxis'], tracker: 'github' })
        t.ok(res.ok, 'should succeed')
        t.deepEqual(createdLabels(h), TRIAGE_LABELS,
            'should create each triage label once')
        t.ok(ghCalls(h).every(c => c.cwd === h.dir),
            'should run gh in the project folder')
    })

test('declining the labels confirmation creates no labels', async t => {
    const h = setup({ ghReady: true, labels: 'skip' })
    const res = await go(h, { pack: ['praxis'], tracker: 'github' })
    t.ok(res.ok, 'should succeed')
    t.equal(ghCalls(h).length, 0, 'should not run gh')
    t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
        TRACKER_DOCS, 'should still write the docs')
})

test('with --yes the labels are created without asking', async t => {
    // isTTY false: --yes is the only way to confirm without a terminal.
    for (const isTTY of [true, false]) {
        const h = setup({ ghReady: true, labels: 'skip', isTTY })
        const res = await go(h, {
            pack: ['praxis'],
            tracker: 'github',
            yes: true,
        })
        t.ok(res.ok, 'should succeed')
        t.equal(h.prompts, 0, 'should not prompt')
        t.deepEqual(createdLabels(h), TRIAGE_LABELS,
            'should create each triage label once')
    }
})

test('without a working gh the labels step is skipped', async t => {
    for (const yes of [true, false]) {
        const h = setup({ ghReady: false, labels: 'create' })
        const res = await go(h, {
            pack: ['praxis'],
            tracker: 'github',
            yes,
        })
        t.ok(res.ok, 'should succeed')
        t.equal(ghCalls(h).length, 0, 'should not run gh')
        t.ok(!h.questions.some(isLabelsQuestion),
            'should not ask about labels')
    }
})

test('the labels are created last, after the docs are written',
    async t => {
        const h = setup({
            files: ['package.json'],
            ghReady: true,
            labels: 'create',
        })
        const docsWritten:boolean[] = []
        const run = h.env.run
        h.env.run = async (cmd) => {
            if (cmd.cmd === 'gh') {
                docsWritten.push(TRACKER_DOCS.every(name => {
                    return existsSync(docPath(h, name))
                }))
            }
            return run(cmd)
        }
        await go(h, { pack: ['praxis', 'hegel'], tracker: 'github' })
        t.deepEqual(docsWritten, [true, true, true, true, true],
            'should have written every doc before each gh command')
        t.ok(h.calls.slice(-5).every(c => c.cmd === 'gh'),
            'should run the gh commands after every other command')
    })

test('the labels confirmation is separate from consent', async t => {
    const h = setup({ ghReady: true, labels: 'create' })
    let callsWhenAsked = -1
    const prompt = h.env.prompt
    h.env.prompt = async (question) => {
        if (isLabelsQuestion(question)) callsWhenAsked = h.calls.length
        return prompt(question)
    }
    await go(h, { pack: ['praxis'], tracker: 'github' })
    t.deepEqual(h.questions.map(isLabelsQuestion), [false, true],
        'should ask for consent, then about the labels')
    t.equal(callsWhenAsked, 1,
        'should ask after the skills were installed')
})

test('other trackers never involve gh', async t => {
    for (const tracker of ['local', 'none', undefined] as const) {
        for (const yes of [true, false]) {
            const h = setup({ ghReady: true, labels: 'create' })
            const res = await go(h, { pack: ['praxis'], tracker, yes })
            t.ok(res.ok, 'should succeed')
            t.equal(ghCalls(h).length, 0,
                `should not run gh with tracker ${tracker}`)
            t.ok(!h.questions.some(isLabelsQuestion),
                'should not ask about labels')
        }
    }
})

test('consent "cancel" never asks about labels', async t => {
    const h = setup({
        ghReady: true,
        consent: 'cancel',
        labels: 'create',
    })
    const res = await go(h, { pack: ['praxis'], tracker: 'github' })
    t.ok(res.ok, 'should succeed')
    t.equal(h.prompts, 1, 'should ask only for consent')
    t.equal(h.calls.length, 0, 'should run nothing')
})

test('labels that already exist do not fail the run', async t => {
    const h = setup({ ghReady: true })
    const run = h.env.run
    h.env.run = async (cmd) => {
        await run(cmd)
        // gh label create exits 1 for an existing label.
        return { code: cmd.cmd === 'gh' ? 1 : 0 }
    }
    const res = await go(h, {
        pack: ['praxis'],
        tracker: 'github',
        yes: true,
    })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(createdLabels(h), TRIAGE_LABELS,
        'should still try every label')
    t.ok(ghCalls(h).every(c => !c.args.includes('--force')),
        'should not overwrite an existing label')
})

/** Each command as `skills add` or as the line a developer would type. */
function commandLines (calls:Command[]):string[] {
    return calls.map(c => (c.args[0] === skillsBin ?
        'skills add' :
        [c.cmd, ...c.args].join(' ')))
}

test('hegel installs its npm package after the skills', async t => {
    const h = setup({ files: ['package.json'], consent: 'everything' })
    const res = await go(h, { pack: ['hegel'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(commandLines(h.calls), [
        'skills add',
        'skills add',
        'npm install --save-dev @hegeldev/hegel',
    ], 'should install the package as a dev dependency, last')
    t.equal(h.calls[2]?.cwd, h.dir, 'should run in the project folder')
})

test('the npm package installs with the project\'s package manager',
    async t => {
        const expected:Record<string, string> = {
            'package-lock.json': 'npm install --save-dev @hegeldev/hegel',
            'npm-shrinkwrap.json': 'npm install --save-dev @hegeldev/hegel',
            'pnpm-lock.yaml': 'pnpm add --save-dev @hegeldev/hegel',
            'yarn.lock': 'yarn add --dev @hegeldev/hegel',
            'bun.lock': 'bun add --dev @hegeldev/hegel',
            'bun.lockb': 'bun add --dev @hegeldev/hegel',
        }
        for (const [lockfile, line] of Object.entries(expected)) {
            const h = setup({ files: ['package.json', lockfile] })
            await go(h, { pack: ['hegel'] })
            t.deepEqual(commandLines(h.calls).slice(2), [line],
                `should match ${lockfile}`)
        }
    })

/**
 * A harness whose project is a subfolder of a workspace. The workspace has
 * a `.git` folder, so a search of the parent folders stops there.
 */
function setupWorkspace (opts:{
    /** Names of files to create in the workspace folder */
    workspace?:string[];
    /** Names of files to create in the project folder */
    project?:string[];
}):Harness {
    const h = setup({ files: opts.workspace })
    mkdirSync(join(h.dir, '.git'))
    h.dir = join(h.dir, 'packages', 'app')
    mkdirSync(h.dir, { recursive: true })
    for (const file of ['package.json', ...opts.project ?? []]) {
        writeFileSync(join(h.dir, file), file === 'package.json' ? '{}' : '')
    }
    return h
}

/** The package manager calls `init` makes for the hegel pack. */
async function hegelInstalls (h:Harness):Promise<Command[]> {
    await go(h, { pack: ['hegel'] })
    return h.calls.filter(c => !isSkillsAdd(c))
}

test('a workspace package installs with the workspace\'s package manager',
    async t => {
        const expected:Record<string, string> = {
            'pnpm-lock.yaml': 'pnpm add --save-dev @hegeldev/hegel',
            'yarn.lock': 'yarn add --dev @hegeldev/hegel',
            'bun.lock': 'bun add --dev @hegeldev/hegel',
            'bun.lockb': 'bun add --dev @hegeldev/hegel',
        }
        for (const [lockfile, line] of Object.entries(expected)) {
            const h = setupWorkspace({ workspace: [lockfile] })
            const installs = await hegelInstalls(h)
            t.deepEqual(commandLines(installs), [line],
                `should match ${lockfile} in a parent folder`)
            t.equal(installs[0]?.cwd, h.dir,
                'should run in the project folder')
        }
    })

test('an npm project inside another manager\'s tree stays with npm',
    async t => {
        for (const lockfile of ['package-lock.json', 'npm-shrinkwrap.json']) {
            for (const parent of ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock']) {
                const h = setupWorkspace({
                    workspace: [parent],
                    project: [lockfile],
                })
                t.deepEqual(commandLines(await hegelInstalls(h)),
                    ['npm install --save-dev @hegeldev/hegel'],
                    `should use npm with ${lockfile} below ${parent}`)
            }
        }
    })

test('yarn.lock wins over package-lock.json in the same folder',
    async t => {
        const files = ['package-lock.json', 'yarn.lock']
        const yarn = ['yarn add --dev @hegeldev/hegel']
        const inProject = setupWorkspace({ project: files })
        t.deepEqual(commandLines(await hegelInstalls(inProject)), yarn,
            'should use Yarn with both in the project folder')
        const inParent = setupWorkspace({ workspace: files })
        t.deepEqual(commandLines(await hegelInstalls(inParent)), yarn,
            'should use Yarn with both in a parent folder')
    })

test('the plan runs bombadil through yarn only in a Plug\'n\'Play project',
    async t => {
        const setupLine = async (h:Harness) => {
            const printed = capture(h)
            await go(h, { pack: ['bombadil'] })
            return printed.find(line => line.includes('bombadil skill setup'))
        }
        for (const loader of ['.pnp.cjs', '.pnp.js']) {
            const inProject = setupWorkspace({ project: [loader] })
            t.ok((await setupLine(inProject))?.startsWith('yarn '),
                `should start with yarn with ${loader} in the project`)
            const inParent = setupWorkspace({ workspace: [loader] })
            t.ok((await setupLine(inParent))?.startsWith('yarn '),
                `should start with yarn with ${loader} in a parent folder`)
        }
        const without = setupWorkspace({ workspace: ['yarn.lock'] })
        t.ok((await setupLine(without))?.startsWith('npx '),
            'should start with npx without a loader')
    })

test('a lockfile above the .git entry is not used', async t => {
    const npm = ['npm install --save-dev @hegeldev/hegel']

    const repo = setupWorkspace({ workspace: ['yarn.lock'] })
    mkdirSync(join(repo.dir, '.git'))
    t.deepEqual(commandLines(await hegelInstalls(repo)), npm,
        'should stop at a .git folder')

    // In a git worktree, .git is a file.
    const worktree = setupWorkspace({
        workspace: ['yarn.lock'],
        project: ['.git'],
    })
    t.deepEqual(commandLines(await hegelInstalls(worktree)), npm,
        'should stop at a .git file')
})

test('with no lockfile up to the .git entry, npm is used', async t => {
    // The search passes the project folder and stops one folder up.
    const h = setupWorkspace({ workspace: ['yarn.lock'] })
    mkdirSync(join(h.dir, '..', '.git'))
    t.deepEqual(commandLines(await hegelInstalls(h)),
        ['npm install --save-dev @hegeldev/hegel'], 'should use npm')
})

test('consent "skills only" runs no package manager', async t => {
    const h = setup({ files: ['package.json'], consent: 'skills-only' })
    const res = await go(h, { pack: ['hegel'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
        'should run only the skills commands')
    t.ok(h.questions[0].choices.some(c => c.value === 'skills-only'),
        'should offer "skills only" as an answer')
})

test('noNpm with yes installs only the skills, without asking',
    async t => {
        const h = setup({ files: ['package.json'] })
        const res = await go(h, { pack: ['hegel'], noNpm: true, yes: true })
        t.ok(res.ok, 'should succeed')
        t.equal(h.prompts, 0, 'should not prompt')
        t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
            'should run only the skills commands')
    })

test('noNpm without yes does not offer "install everything"', async t => {
    const h = setup({ files: ['package.json'], consent: 'skills-only' })
    const res = await go(h, { pack: ['hegel'], noNpm: true })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(h.questions.map(q => q.choices.map(c => c.value)),
        [['skills-only', 'cancel']],
        'should ask once, offering skills only or cancel')
    t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
        'should run only the skills commands')
})

/** A project that already depends on hegel's npm package. */
function hegelProject (field:string):Harness {
    const h = setup()
    writeFileSync(join(h.dir, 'package.json'), JSON.stringify({
        [field]: { '@hegeldev/hegel': '0.6.7' },
    }))
    return h
}

test('an npm package the project already has is not installed again',
    async t => {
        for (const field of [
            'dependencies',
            'devDependencies',
            'optionalDependencies',
        ]) {
            const h = hegelProject(field)
            const res = await go(h, { pack: ['hegel'], yes: true })
            t.ok(res.ok, 'should succeed')
            t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
                `should run only the skills commands with it in ${field}`)
        }
    })

test('--force installs an npm package the project already has',
    async t => {
        const h = hegelProject('dependencies')
        await go(h, { pack: ['hegel'], force: true, yes: true })
        t.deepEqual(commandLines(h.calls).slice(2),
            ['npm install --save-dev @hegeldev/hegel'],
            'should run the npm install')
    })

test('hegel without a package.json installs only its skills', async t => {
    const h = setup()
    const printed:string[] = []
    h.env.print = line => { printed.push(line) }
    const res = await go(h, { pack: ['hegel'], yes: true })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
        'should run only the skills commands')
    t.ok(printed.some(line => line.includes('@hegeldev/hegel')),
        'should say that the npm package is left out')
})

test('hegel on darwin-x64 installs only its skills', async t => {
    const h = setup({
        files: ['package.json'],
        platform: 'darwin',
        arch: 'x64',
    })
    const res = await go(h, { pack: ['hegel'], yes: true })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(commandLines(h.calls), ['skills add', 'skills add'],
        'should run only the skills commands')
})

test('hegel installs its npm package on every supported platform',
    async t => {
        const supported:[NodeJS.Platform, string][] = [
            ['linux', 'x64'],
            ['linux', 'arm64'],
            ['darwin', 'arm64'],
            ['win32', 'x64'],
            ['win32', 'arm64'],
        ]
        for (const [platform, arch] of supported) {
            const h = setup({ files: ['package.json'], platform, arch })
            await go(h, { pack: ['hegel'], yes: true })
            t.equal(h.calls.length, 3,
                `should run the npm install on ${platform}-${arch}`)
        }
    })

test('praxis alone never runs a package manager', async t => {
    for (const consent of ['everything', 'skills-only', 'cancel']) {
        const h = setup({ files: ['package.json'], consent })
        const res = await go(h, { pack: ['praxis'] })
        t.ok(res.ok, 'should succeed')
        t.deepEqual(commandLines(h.calls),
            consent === 'cancel' ? [] : ['skills add'],
            `should run no package manager with consent "${consent}"`)
    }
})

test('consent "cancel" runs no skills or npm command', async t => {
    const h = setup({ files: ['package.json'], consent: 'cancel' })
    const res = await go(h, { pack: ['hegel'] })
    t.ok(res.ok, 'should succeed')
    t.equal(h.prompts, 1, 'should ask for consent')
    t.deepEqual(h.calls, [], 'should run nothing')
})

/** Put a folder with a SKILL.md in `skillsPath` for each skill. */
function writeSkills (skillsPath:string, skills:string[]) {
    for (const skill of skills) {
        const folder = join(skillsPath, skill)
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, 'SKILL.md'), `# ${skill}\n`)
    }
}

/** Put installed-looking skill folders in the project, before a run. */
function installSkills (
    h:Harness,
    skills:string[],
    skillsDir = '.agents/skills'
) {
    writeSkills(join(h.dir, skillsDir), skills)
}

/**
 * Whether the `skills` CLI finds a skill where it is told to look. A pinned
 * repo has every skill. A path is local only when it is absolute or starts
 * with a dot, and then the skill must really be there.
 */
function isInOrigin (origin:string, skill:string, cwd:string):boolean {
    if (/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(origin)) return true
    return (isAbsolute(origin) || /^\.\.?[\\/]/.test(origin)) &&
        existsSync(join(resolve(cwd, origin), skill, 'SKILL.md'))
}

/**
 * What a successful `skills add` does: put every requested skill in the
 * folder of every requested agent. An unknown agent name gets nothing, and
 * neither does a skill that is not where the command says.
 */
function installRequested ({ args, cwd }:Command) {
    const skills = flagValues(args, '--skill')
        .filter(skill => isInOrigin(args[2], skill, cwd))
    const agents = flagValues(args, '-a')
    for (const { id, projectSkillsDir } of getSupportedAgents()) {
        if (!agents.includes(id)) continue
        writeSkills(join(cwd, projectSkillsDir), skills)
    }
}

const praxisSkills = [
    'mutation-challenger',
    'proptest-praxis',
    'root-and-branch',
    'write-plans',
]

/** Skills with a SKILL.md in a skills folder, sorted. */
function skillsIn (h:Harness, skillsDir = '.agents/skills'):string[] {
    const folder = join(h.dir, skillsDir)
    if (!existsSync(folder)) return []
    return readdirSync(folder)
        .filter(skill => existsSync(join(folder, skill, 'SKILL.md')))
        .sort()
}

/** What is in the project folder, leaving out the installed skills. */
function projectFiles (h:Harness):string[] {
    return readdirSync(h.dir)
        .filter(name => name !== '.agents' && name !== '.claude')
}

test('the fake run installs every skill a command names', async t => {
    const h = setup()
    const res = await go(h, { pack: ['praxis', 'hegel'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(skillsIn(h), [
        'antithesis-research',
        'hegel',
        'hegel-review',
        ...praxisSkills,
    ].sort(), 'should put each skill in the shared folder')
})

test('the fake run installs for each agent it knows', async t => {
    const h = setup()
    const res = await go(h, { pack: ['praxis'], agent: ['claude-code'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(skillsIn(h), praxisSkills, 'should install for universal')
    t.deepEqual(skillsIn(h, '.claude/skills'), praxisSkills,
        'should install for Claude Code')
})

test('the fake run installs in the folder the command runs in', async t => {
    const h = setup()
    const folder = join(h.dir, 'packages', 'app')
    mkdirSync(folder, { recursive: true })
    const res = await init({ pack: ['praxis'] }, folder, h.env)
    t.ok(res.ok, 'should succeed')
    t.deepEqual(skillsIn(h, 'packages/app/.agents/skills'), praxisSkills,
        'should install in the project folder')
    t.deepEqual(skillsIn(h), [], 'should install nothing above it')
})

test('the fake run creates nothing for an unknown agent', async t => {
    const h = setup()
    const res = await go(h, { pack: ['praxis'], agent: ['not-an-agent'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(agentsPerCommand(h), [['not-an-agent', 'universal']],
        'should ask for the unknown agent')
    t.deepEqual(readdirSync(h.dir).sort(), ['.agents', 'AGENTS.md'],
        'should add only the shared folder and the file init writes')
    t.deepEqual(skillsIn(h), praxisSkills, 'should install for universal')
})

test('the fake run only records a command that is not a skills add',
    async t => {
        const h = setup({ files: ['package.json'], ghReady: true })
        await go(h, {
            pack: ['hegel', 'bombadil'],
            agent: ['claude-code'],
            tracker: 'github',
            yes: true,
        })
        const others = h.calls.filter(cmd => !isSkillsAdd(cmd))
        for (const name of ['npm', 'gh', process.execPath]) {
            t.ok(others.some(c => c.cmd === name), `should cover ${name}`)
        }
        const empty = setup()
        for (const cmd of others) {
            // Run in the empty project, where an install would show.
            const res = await empty.env.run({ ...cmd, cwd: empty.dir })
            t.equal(res.code, 0, 'should succeed')
        }
        t.equal(empty.calls.length, others.length, 'should record each one')
        t.deepEqual(readdirSync(empty.dir), [], 'should create nothing')
    })

test('nothing is run when every skill of the pack is installed',
    async t => {
        const h = setup()
        installSkills(h, campaignSkills)
        const res = await go(h, { pack: ['campaign'] })
        t.ok(res.ok, 'should succeed')
        t.equal(h.calls.length, 0, 'should run no command')
    })

test('a source with every skill installed gets no command', async t => {
    const h = setup()
    installSkills(h, ['hegel', 'hegel-review'])
    const res = await go(h, { pack: ['hegel'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(sources(h.calls).map(s => s.split('@')[0]),
        ['antithesishq/antithesis-skills'],
        'should install only from the source with a missing skill')
})

test('campaign over an installed praxis adds only what is missing',
    async t => {
        const h = setup()
        installSkills(h, praxisSkills)
        const res = await go(h, { pack: ['campaign'] })
        t.ok(res.ok, 'should succeed')
        t.equal(h.calls.length, 2, 'should run one command per origin')
        t.deepEqual(namedSkills(h.calls), [
            'proptest-campaign',
            'write-agent-prompts',
            'write-reports',
        ], 'should name only the three missing skills')
    })

test('praxis over an installed campaign changes nothing', async t => {
    const h = setup()
    installSkills(h, campaignSkills)
    const res = await go(h, { pack: ['praxis'] })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 0, 'should run no command')
    t.deepEqual(readdirSync(join(h.dir, '.agents', 'skills')).sort(),
        campaignSkills, 'should keep every skill folder')
})

test('a partial install is completed with only the missing skill',
    async t => {
        const h = setup()
        installSkills(h, praxisSkills.filter(s => s !== 'root-and-branch'))
        await go(h, { pack: ['praxis'] })
        t.equal(h.calls.length, 1, 'should run one command')
        t.deepEqual(flagValues(h.calls[0].args, '--skill'),
            ['root-and-branch'], 'should name only the missing skill')
    })

const INSTALLED_BUNDLE = 'node_modules/@substrate-system/proptest/dist/skills'

/** Put the bundled skills in a folder of the project, as npm does. */
function bundleInside (h:Harness, path = INSTALLED_BUNDLE):string {
    const folder = join(h.dir, path)
    writeSkills(folder, ['proptest-campaign'])
    h.env.skillsDir = folder
    return folder
}

test('a bundle inside the project is named by a ./ path', async t => {
    // The second is a folder name that only looks like a parent folder.
    for (const path of [INSTALLED_BUNDLE, '..tools/skills']) {
        const h = setup()
        const folder = bundleInside(h, path)
        const res = await go(h, { pack: ['campaign'] })
        t.ok(res.ok, 'should succeed')
        t.deepEqual(fromBundle(h.calls, folder).map(c => c.args[2]),
            [`./${path}`], 'should be relative to the project')
    }
})

test('a bundle outside the project is named by an absolute path',
    async t => {
        const h = setup()
        const project = join(h.dir, 'packages', 'app')
        mkdirSync(project, { recursive: true })
        // Hoisted to the workspace root, then in a sibling whose name
        // starts with the project's.
        for (const path of [INSTALLED_BUNDLE, 'packages/app-2/skills']) {
            h.calls.length = 0
            const folder = bundleInside(h, path)
            const res = await init({ pack: ['campaign'], force: true },
                project, h.env)
            t.ok(res.ok, 'should succeed')
            t.deepEqual(fromBundle(h.calls, folder).map(c => c.args[2]),
                [folder], 'should be the full path')
        }
    })

test('any proptest-campaign in place is skipped without --force',
    async t => {
        const h = setup()
        // Upstream's own skill looks the same from outside.
        installSkills(h, ['proptest-campaign'])
        const printed = capture(h)
        const res = await go(h, { pack: ['campaign'] })
        t.ok(res.ok, 'should succeed')
        t.equal(fromBundle(h.calls).length, 0, 'should not use the bundle')
        t.deepEqual(namedSkills(h.calls), pinnedCampaignSkills,
            'should install the other skills')
        t.ok(printed.some(line => {
            return line.startsWith('skip') &&
                line.includes('proptest-campaign')
        }), 'should name it in the plan as skipped')

        await go(h, { pack: ['campaign'], force: true })
        t.equal(fromBundle(h.calls).length, 1,
            'should use the bundle with --force')
    })

test('a second init runs nothing after the first installed the skills',
    async t => {
        const h = setup()
        const answers:InitAnswers = {
            pack: ['campaign', 'hegel'],
            agent: ['claude-code'],
        }
        await go(h, answers)
        t.equal(h.calls.length, 4, 'should install from each origin')
        const res = await go(h, answers)
        t.ok(res.ok, 'should succeed the second time')
        t.equal(h.calls.length, 4, 'should run no further command')
    })

test('an agent added on a rerun gets the skills already installed',
    async t => {
        for (const agent of ['claude-code', 'continue']) {
            const h = setup()
            installSkills(h, praxisSkills)
            const res = await go(h, { pack: ['praxis'], agent: [agent] })
            t.ok(res.ok, 'should succeed')
            t.deepEqual(agentsPerCommand(h), [[agent, 'universal']],
                `should run one command that names ${agent}`)
            t.deepEqual(flagValues(h.calls[0]?.args ?? [], '--skill').sort(),
                praxisSkills, 'should name every skill the agent lacks')
        }
    })

test('a rerun for an added agent names only the skills it lacks',
    async t => {
        const h = setup()
        installSkills(h, praxisSkills)
        installSkills(h, ['write-plans'], '.claude/skills')
        await go(h, { pack: ['praxis'], agent: ['claude-code'] })
        t.deepEqual(flagValues(h.calls[0]?.args ?? [], '--skill').sort(),
            praxisSkills.filter(s => s !== 'write-plans'),
            'should leave out the skill that is in both folders')
    })

test('nothing is run when every chosen agent has the skills', async t => {
    const h = setup()
    installSkills(h, praxisSkills)
    installSkills(h, praxisSkills, '.claude/skills')
    // Cursor reads the shared folder, so it needs no folder of its own.
    const res = await go(h, {
        pack: ['praxis'],
        agent: ['claude-code', 'cursor'],
    })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 0, 'should run no command')
})

test('a rerun leaves an unknown agent name to the skills CLI', async t => {
    const h = setup()
    installSkills(h, praxisSkills)
    await go(h, { pack: ['praxis'], agent: ['not-an-agent'] })
    t.deepEqual(agentsPerCommand(h), [['not-an-agent', 'universal']],
        'should not report the skills as installed for it')
})

test('--force reinstalls every skill of the pack', async t => {
    const h = setup()
    installSkills(h, campaignSkills)
    const res = await go(h, { pack: ['campaign'], force: true })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.length, 2, 'should run one command per origin')
    t.equal(fromBundle(h.calls).length, 1, 'should reinstall the bundle')
    t.deepEqual(namedSkills(h.calls), campaignSkills,
        'should name the full skill set')
})

test('a pack is installed only when all of its skills are', async t => {
    const packs:[SkillPackName, string[]][] = [
        ['campaign', campaignSkills],
        ['praxis', praxisSkills],
        ['hegel', ['hegel', 'hegel-review']],
    ]
    for (const [pack, skills] of packs) {
        const h = setup()
        const exists = (path:string) => existsSync(join(h.dir, path))
        t.ok(!isPackInstalled(pack, exists),
            `${pack} should not be installed in an empty project`)
        for (const missing of skills) {
            const partial = setup()
            installSkills(partial, skills.filter(s => s !== missing))
            t.ok(!isPackInstalled(pack, path => {
                return existsSync(join(partial.dir, path))
            }), `${pack} should not be installed without ${missing}`)
        }
        installSkills(h, skills)
        t.ok(isPackInstalled(pack, exists),
            `${pack} should be installed with all of its skills`)
    }
})

const BOMBADIL_PACKAGE = '@antithesishq/bombadil'
const BOMBADIL_INSTALL = `npm install --save-dev ${BOMBADIL_PACKAGE}`
const BOMBADIL_SETUP = 'bombadil skill setup --project --agent codex'

/** Whether a command runs the project's own bombadil, through node. */
function isBombadil ({ cmd, args }:Command):boolean {
    return cmd === process.execPath &&
        args[0].includes('@antithesishq/bombadil')
}

/** Each command by the repo, the npm line or the bombadil arguments. */
function summary (calls:Command[]):string[] {
    return calls.map(c => {
        if (isBombadil(c)) return ['bombadil', ...c.args.slice(1)].join(' ')
        return c.args[0] === skillsBin ?
            sources([c])[0].split('@')[0] :
            [c.cmd, ...c.args].join(' ')
    })
}

test('bombadil installs research, then the binary, then its skills',
    async t => {
        const h = setup({ files: ['package.json'] })
        const res = await go(h, { pack: ['bombadil'] })
        t.ok(res.ok, 'should succeed')
        t.deepEqual(summary(h.calls), [
            'antithesishq/antithesis-skills',
            BOMBADIL_INSTALL,
            BOMBADIL_SETUP,
        ], 'should run the three commands in order')
        t.deepEqual(flagValues(h.calls[0].args, '--skill'),
            ['antithesis-research'], 'should add only the research skill')
        t.equal(h.calls[2]?.cwd, h.dir, 'should set up the project folder')
    })

test('bombadil is set up for Claude Code only when it is selected',
    async t => {
        const expected:[string[], string[]][] = [
            [[], ['codex']],
            [['cursor'], ['codex']],
            [['claude-code'], ['codex', 'claude']],
        ]
        for (const [agent, bombadilAgents] of expected) {
            const h = setup({ files: ['package.json'] })
            await go(h, { pack: ['bombadil'], agent })
            const [command] = h.calls.filter(isBombadil)
            t.deepEqual(flagValues(command.args, '--agent'),
                bombadilAgents, `should fit --agent ${agent}`)
        }
    })

test('init makes no Claude Code links for bombadil', async t => {
    const h = setup({ files: ['package.json'] })
    const res = await go(h, {
        pack: ['bombadil'],
        agent: ['claude-code'],
    })
    t.ok(res.ok, 'should succeed')
    t.equal(h.calls.filter(isBombadil).length, 1, 'should set it up')
    // Read with readdir, which also lists a link that points nowhere.
    t.deepEqual(readdirSync(join(h.dir, '.claude', 'skills')),
        ['antithesis-research'],
        'should hold only what the skills command installed')
})

/** Collect the lines `init` prints. */
function capture (h:Harness):string[] {
    const printed:string[] = []
    h.env.print = line => { printed.push(line) }
    return printed
}

test('skills only skips bombadil alone, and research with it', async t => {
    const answers:[string, InitAnswers][] = [
        ['consent', { pack: ['bombadil'] }],
        ['--no-npm', { pack: ['bombadil'], noNpm: true }],
        ['--no-npm --yes', { pack: ['bombadil'], noNpm: true, yes: true }],
    ]
    for (const [name, given] of answers) {
        const h = setup({ files: ['package.json'], consent: 'skills-only' })
        const printed = capture(h)
        const res = await go(h, given)
        t.ok(res.ok, `should succeed with ${name}`)
        t.deepEqual(summary(h.calls), [], `should run nothing with ${name}`)
        for (const command of [BOMBADIL_INSTALL, BOMBADIL_SETUP]) {
            t.ok(printed.some(line => line.endsWith(command)),
                `should print "${command}" with ${name}`)
        }
        t.ok(printed.some(line => line.startsWith('skip antithesis-research')),
            `should say research is skipped with ${name}`)
    }
})

test('skills only still installs hegel\'s skills and research', async t => {
    for (const yes of [true, false]) {
        const h = setup({ files: ['package.json'], consent: 'skills-only' })
        const res = await go(h, {
            pack: ['hegel', 'bombadil'],
            yes,
            noNpm: yes,
        })
        t.ok(res.ok, 'should succeed')
        t.deepEqual(summary(h.calls), [
            'hegeldev/hegel-skill',
            'antithesishq/antithesis-skills',
        ], 'should run only the skills commands')
    }
})

test('hegel and bombadil together install research once', async t => {
    const h = setup({ files: ['package.json'] })
    await go(h, { pack: ['hegel', 'bombadil'] })
    t.equal(h.calls.filter(c => {
        return c.args.includes('antithesis-research')
    }).length, 1, 'should name it in one command')
    t.deepEqual(summary(h.calls).slice(2), [
        'npm install --save-dev @hegeldev/hegel @antithesishq/bombadil',
        BOMBADIL_SETUP,
    ], 'should set bombadil up after every npm package is installed')
})

test('bombadil without a package.json runs no command', async t => {
    const h = setup()
    const printed = capture(h)
    const res = await go(h, { pack: ['bombadil'], yes: true })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(summary(h.calls), [], 'should run nothing')
    t.ok(printed.some(line => line.startsWith('skip bombadil')),
        'should say bombadil is skipped')
    t.ok(printed.some(line => line.startsWith('skip antithesis-research')),
        'should say research is skipped')

    const both = setup()
    await go(both, { pack: ['bombadil', 'hegel'], yes: true })
    t.deepEqual(summary(both.calls), [
        'hegeldev/hegel-skill',
        'antithesishq/antithesis-skills',
    ], 'should still run the commands for hegel')
})

const BOMBADIL_PLATFORMS = ['linux-x64', 'linux-arm64', 'darwin-arm64']
const OTHER_PLATFORMS = ['darwin-x64', 'win32-x64', 'win32-arm64']

test('bombadil runs only on the platforms it supports', async t => {
    for (const name of [...BOMBADIL_PLATFORMS, ...OTHER_PLATFORMS]) {
        const [platform, arch] = name.split('-')
        const h = setup({
            files: ['package.json'],
            platform: platform as NodeJS.Platform,
            arch,
        })
        const res = await go(h, { pack: ['bombadil'], yes: true })
        t.ok(res.ok, 'should succeed')
        t.equal(h.calls.length, BOMBADIL_PLATFORMS.includes(name) ? 3 : 0,
            `should fit ${name}`)
    }
})

test('a pack is disabled with a reason when it can\'t be used', async t => {
    const withPackage = (path:string) => path === 'package.json'
    const empty = () => false
    for (const platform of BOMBADIL_PLATFORMS) {
        t.equal(packBlocker('bombadil', { platform, exists: withPackage }),
            undefined, `should allow bombadil on ${platform}`)
        t.ok(packBlocker('bombadil', { platform, exists: empty }),
            'should give a reason for a missing package.json')
    }
    for (const platform of OTHER_PLATFORMS) {
        t.ok(packBlocker('bombadil', { platform, exists: withPackage }),
            `should give a reason on ${platform}`)
        t.equal(packBlocker('hegel', { platform, exists: empty }),
            undefined, 'should never disable hegel, which has skills to use')
    }
})

/**
 * The report of `bombadil skill status --project --json`, version 0.9.0,
 * cut down to one skill. It lists both folders whether or not they exist.
 */
function statusReport (shared:string, claude:string):string {
    const skill = 'skills/fuzzing-with-bombadil/SKILL.md'
    return JSON.stringify({
        dry_run: false,
        agents: [
            { agent: 'claude', found: true },
            { agent: 'codex', found: true },
        ],
        skills: [
            {
                path: `/project/.agents/${skill}`,
                agents: ['codex', 'copilot', 'cursor', 'pi'],
                state: shared,
            },
            {
                path: `/project/.claude/${skill}`,
                agents: ['claude'],
                state: claude,
            },
        ],
    })
}

/** A project with bombadil in its package.json. */
function bombadilProject (bombadilStatus?:string):Harness {
    const h = setup({ bombadilStatus })
    writeFileSync(join(h.dir, 'package.json'), JSON.stringify({
        devDependencies: { '@antithesishq/bombadil': '^0.9.0' },
    }))
    return h
}

test('an installed bombadil is not installed again', async t => {
    const h = bombadilProject(statusReport('current', 'missing'))
    const printed = capture(h)
    const res = await go(h, { pack: ['bombadil'] })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(summary(h.calls), ['antithesishq/antithesis-skills'],
        'should add only the missing research skill')
    t.ok(printed.some(line => line.startsWith('skip bombadil')),
        'should say bombadil is skipped')
    t.ok(printed.some(line => line.startsWith(`skip ${BOMBADIL_PACKAGE}`)),
        'should say its npm package is skipped')
})

test('--force installs an installed bombadil again', async t => {
    const h = bombadilProject(statusReport('current', 'current'))
    await go(h, { pack: ['bombadil'], force: true })
    t.deepEqual(summary(h.calls), [
        'antithesishq/antithesis-skills',
        BOMBADIL_INSTALL,
        BOMBADIL_SETUP,
    ], 'should run both bombadil commands')
})

test('skills only over an installed bombadil adds research', async t => {
    const h = bombadilProject(statusReport('current', 'missing'))
    await go(h, { pack: ['bombadil'], noNpm: true, yes: true })
    t.deepEqual(summary(h.calls), ['antithesishq/antithesis-skills'],
        'should not count an installed pack as skipped')
})

test('skills only never adds a listed bombadil, even with --force',
    async t => {
        const h = bombadilProject(statusReport('current', 'current'))
        await go(h, {
            pack: ['bombadil'],
            noNpm: true,
            force: true,
            yes: true,
        })
        t.deepEqual(summary(h.calls), [
            'antithesishq/antithesis-skills',
            BOMBADIL_SETUP,
        ], 'should set it up and run no package manager')
    })

/** Status reports that leave bombadil's shared skills to be set up. */
const NOT_IN_PLACE:[string, string|undefined][] = [
    ['missing skills', statusReport('missing', 'missing')],
    ['foreign skills', statusReport('foreign', 'missing')],
    ['a binary that can\'t run', undefined],
    ['a report of no skills', '{}'],
    ['a report that can\'t be read', 'not json'],
]

test('a listed bombadil is set up again but never added again', async t => {
    for (const [reason, status] of NOT_IN_PLACE) {
        const h = bombadilProject(status)
        const printed = capture(h)
        const res = await go(h, { pack: ['bombadil'] })
        t.ok(res.ok, `should succeed with ${reason}`)
        t.deepEqual(summary(h.calls), [
            'antithesishq/antithesis-skills',
            BOMBADIL_SETUP,
        ], `should only run the setup with ${reason}`)
        t.ok(printed.some(line => (
            line.startsWith(`skip ${BOMBADIL_PACKAGE}`)
        )), `should say the npm package is skipped with ${reason}`)
    }
})

test('skills only sets up a listed bombadil, with research', async t => {
    for (const [reason, status] of NOT_IN_PLACE) {
        const h = bombadilProject(status)
        const res = await go(h, {
            pack: ['bombadil'],
            noNpm: true,
            yes: true,
        })
        t.ok(res.ok, `should succeed with ${reason}`)
        t.deepEqual(summary(h.calls), [
            'antithesishq/antithesis-skills',
            BOMBADIL_SETUP,
        ], `should run no package manager with ${reason}`)
    }
})

test('consent "skills only" runs what --no-npm does for bombadil',
    async t => {
        const pack:InitAnswers['pack'] = ['hegel', 'bombadil']
        const flag = bombadilProject()
        await go(flag, { pack, noNpm: true, yes: true })
        const consent = bombadilProject()
        consent.env.prompt = (async () => 'skills-only') as PromptFn
        await go(consent, { pack })
        t.deepEqual(summary(consent.calls), summary(flag.calls),
            'should run the same commands')
        t.equal(consent.calls.filter(isBombadil).length, 1,
            'should set bombadil up')
    })

test('adding claude-code on a rerun only sets bombadil up', async t => {
    const h = bombadilProject(statusReport('current', 'missing'))
    await go(h, { pack: ['bombadil'], agent: ['claude-code'] })
    t.deepEqual(summary(h.calls), [
        'antithesishq/antithesis-skills',
        `${BOMBADIL_SETUP} --agent claude`,
    ], 'should name both agents and run no package manager')
})

test('a bombadil that is not listed is added, then set up', async t => {
    // In a workspace, a hoisted binary can run without being listed here.
    const h = setup({
        files: ['package.json'],
        bombadilStatus: statusReport('current', 'current'),
    })
    await go(h, { pack: ['bombadil'] })
    t.deepEqual(summary(h.calls), [
        'antithesishq/antithesis-skills',
        BOMBADIL_INSTALL,
        BOMBADIL_SETUP,
    ], 'should run both commands in order')
})

test('a failed setup of a listed bombadil stops the run', async t => {
    const h = bombadilProject()
    const { run } = h.env
    h.env.run = async cmd => {
        const result = await run(cmd)
        return isBombadil(cmd) ? { code: 1 } : result
    }
    const res = await go(h, { pack: ['bombadil'] })
    t.ok(!res.ok, 'should fail')
    t.ok(res.remaining[0]?.includes('bombadil skill setup'),
        'should name the setup as the step that failed')
    t.ok(!existsSync(join(h.dir, 'AGENTS.md')), 'should write nothing')
})

test('an outdated bombadil skill still counts as installed', async t => {
    const h = bombadilProject(statusReport('outdated', 'current'))
    await go(h, { pack: ['bombadil'], agent: ['claude-code'] })
    t.equal(h.calls.filter(isBombadil).length, 0, 'should not set it up')
})

test('a missing browser warns but does not block bombadil', async t => {
    const runs = [true, false].map(hasBrowser => {
        const h = setup({ files: ['package.json'], hasBrowser })
        return { h, printed: capture(h) }
    })
    for (const { h } of runs) {
        const res = await go(h, { pack: ['bombadil'], yes: true })
        t.ok(res.ok, 'should succeed')
    }
    const [found, missing] = runs
    t.equal(missing.h.calls.length, 3, 'should run every command')
    t.deepEqual(summary(missing.h.calls), summary(found.h.calls),
        'should run the same commands as with a browser')
    const links = (lines:string[]) => {
        return lines.filter(line => line.includes('https://')).length
    }
    t.equal(links(found.printed), 0, 'should not warn with a browser')
    t.equal(links(missing.printed), 1, 'should link the docs without one')
})

test('packs that need no browser never warn about one', async t => {
    const h = setup({ files: ['package.json'], hasBrowser: false })
    const printed = capture(h)
    await go(h, { pack: ['hegel'], yes: true })
    t.ok(!printed.some(line => line.includes('https://')),
        'should not warn for hegel')
})

const START = '<!-- proptest:start -->'
const END = '<!-- proptest:end -->'

function readProject (h:Harness, name:string):string {
    return readFileSync(join(h.dir, name), 'utf8')
}

/**
 * A file with a marked section, split at its markers. Throws unless there
 * is exactly one opening marker followed by one closing marker.
 */
function splitSection (text:string) {
    const [before, rest, ...starts] = text.split(START)
    const [section, after, ...ends] = (rest ?? '').split(END)
    if (after === undefined || starts.length || ends.length) {
        throw new Error(`expected one pair of markers in:\n${text}`)
    }
    return { before, section, after }
}

test('AGENTS.md is created with one marked section', async t => {
    const h = setup()
    const res = await go(h, { pack: ['praxis'], tracker: 'local' })
    t.ok(res.ok, 'should succeed')
    const { section } = splitSection(readProject(h, 'AGENTS.md'))
    t.ok(section.trim(), 'should have text between the markers')
})

test('an existing AGENTS.md keeps its text and gains the section',
    async t => {
        // With and without a final newline, and with odd line endings.
        for (const text of ['# Mine\n\nUse tabs.\n', '# Mine', 'a\r\nb\r\n']) {
            const h = setup()
            writeFileSync(join(h.dir, 'AGENTS.md'), text)
            await go(h, { pack: ['praxis'], tracker: 'local' })
            const { before, section } = splitSection(
                readProject(h, 'AGENTS.md'))
            t.ok(before.startsWith(text), 'should keep the existing text')
            t.ok(before.endsWith('\n'),
                'should put the marker on a line of its own')
            t.ok(section.trim(), 'should add the section')
        }
    })

test('a rerun replaces the section and nothing around it', async t => {
    const h = setup()
    const path = join(h.dir, 'AGENTS.md')
    writeFileSync(path, '# Mine\n')
    await go(h, { pack: ['praxis'], tracker: 'local' })
    // Text after the section, with characters `replace` would expand.
    writeFileSync(path, `${readFileSync(path, 'utf8')}\nCosts $& or $1.`)
    const first = readProject(h, 'AGENTS.md')

    await go(h, { pack: ['praxis'], tracker: 'local' })
    t.equal(readProject(h, 'AGENTS.md'), first,
        'should change nothing when the answers are the same')

    await go(h, { pack: ['hegel'], tracker: 'github' })
    const old = splitSection(first)
    const now = splitSection(readProject(h, 'AGENTS.md'))
    t.equal(now.before, old.before, 'should keep the text before')
    t.equal(now.after, old.after, 'should keep the text after')
})

test('a section that lost a marker is written again, once', async t => {
    for (const lost of [START, END]) {
        const h = setup()
        const path = join(h.dir, 'AGENTS.md')
        await go(h, { pack: ['praxis'] })
        const damaged = readFileSync(path, 'utf8').replace(lost, '')
        writeFileSync(path, `# Mine\n${damaged}\n# Also mine\n`)
        await go(h, { pack: ['praxis'] })
        const { before, after } = splitSection(readProject(h, 'AGENTS.md'))
        t.ok((before + after).includes('# Mine\n'),
            'should keep the text before')
        t.ok((before + after).includes('# Also mine\n'),
            'should keep the text after')
    }
})

/** The text between the markers after a run. */
async function sectionFor (
    answers:InitAnswers,
    h = setup({ files: ['package.json'] })
):Promise<string> {
    const res = await go(h, answers)
    if (!res.ok) throw new Error('init failed')
    return splitSection(readProject(h, 'AGENTS.md')).section
}

test('a rerun with other answers changes the section', async t => {
    const h = setup({ files: ['package.json'] })
    const sections:string[] = []
    for (const answers of [
        { pack: ['praxis'], tracker: 'local' },
        { pack: ['praxis'], tracker: 'github' },
        { pack: ['praxis'], tracker: 'none' },
        { pack: ['campaign'], tracker: 'none' },
        { pack: ['hegel'], tracker: 'none' },
        { pack: ['bombadil'], tracker: 'none' },
        { pack: ['hegel', 'bombadil'], tracker: 'none' },
    ] satisfies InitAnswers[]) {
        sections.push(await sectionFor(answers, h))
    }
    t.equal(new Set(sections).size, sections.length,
        'should write a different section each time')
})

test('the section is written with no tracker and with hegel alone',
    async t => {
        for (const answers of [
            { pack: ['praxis'], tracker: 'none' },
            { pack: ['hegel'], tracker: 'local' },
            { pack: ['hegel'] },
        ] satisfies InitAnswers[]) {
            t.ok((await sectionFor(answers)).trim(),
                'should have text between the markers')
        }
    })

test('a skipped bombadil adds nothing to the section', async t => {
    const skillsOnly = { noNpm: true, yes: true }
    t.equal(
        await sectionFor({ pack: ['praxis', 'bombadil'], ...skillsOnly }),
        await sectionFor({ pack: ['praxis'], ...skillsOnly }),
        'should leave out bombadil and the research with skills only')
    t.equal(
        await sectionFor({ pack: ['hegel', 'bombadil'], ...skillsOnly }),
        await sectionFor({ pack: ['hegel'], ...skillsOnly }),
        'should keep only the hegel part of the research')
    t.equal(
        await sectionFor({ pack: ['praxis', 'bombadil'] }, setup()),
        await sectionFor({ pack: ['praxis'] }, setup()),
        'should leave out a disabled bombadil')
})

test('skills only keeps the section of a listed bombadil', async t => {
    const answers:InitAnswers = { pack: ['bombadil'], tracker: 'local' }
    const status = statusReport('missing', 'missing')
    t.equal(
        await sectionFor({ ...answers, noNpm: true, yes: true },
            bombadilProject(status)),
        await sectionFor(answers),
        'should match a run that installs everything')
})

test('"skills only" at the prompt gives the same section as --no-npm',
    async t => {
        const files = ['package.json']
        const answers:InitAnswers = { pack: ['hegel', 'bombadil'] }
        t.equal(
            await sectionFor(answers,
                setup({ files, consent: 'skills-only' })),
            await sectionFor({ ...answers, noNpm: true, yes: true }),
            'should leave out the skipped pack')
    })

test('research installed by an earlier run stays in the section',
    async t => {
        const h = setup()
        installSkills(h, ['antithesis-research'])
        t.ok(await sectionFor({ pack: ['praxis'] }, h) !==
            await sectionFor({ pack: ['praxis'] }),
        'should differ from a project without the research skill')

        const noFile = setup()
        mkdirSync(join(noFile.dir, '.agents/skills/antithesis-research'), {
            recursive: true,
        })
        t.equal(await sectionFor({ pack: ['praxis'] }, noFile),
            await sectionFor({ pack: ['praxis'] }),
            'should not count a folder with no SKILL.md')
    })

const claude:InitAnswers = { pack: ['praxis'], agent: ['claude-code'] }

/** How many lines of the project's CLAUDE.md import AGENTS.md. */
function importLines (h:Harness):number {
    return readProject(h, 'CLAUDE.md').split(/\r?\n/)
        .filter(line => line.trim() === '@AGENTS.md').length
}

test('Claude Code gets a CLAUDE.md that imports AGENTS.md once',
    async t => {
        const h = setup()
        await go(h, claude)
        t.equal(importLines(h), 1, 'should create the file and the import')
        const first = readProject(h, 'CLAUDE.md')
        await go(h, claude)
        t.equal(readProject(h, 'CLAUDE.md'), first,
            'should not change it on a second run')
        await go(h, { ...claude, force: true })
        t.equal(readProject(h, 'CLAUDE.md'), first,
            'should not change it with --force')
    })

test('an existing CLAUDE.md keeps its content', async t => {
    for (const text of ['# Mine\n', 'See @AGENTS.md too', 'a\r\n']) {
        const h = setup()
        writeFileSync(join(h.dir, 'CLAUDE.md'), text)
        await go(h, claude)
        t.ok(readProject(h, 'CLAUDE.md').startsWith(text),
            'should keep the existing text')
        t.equal(importLines(h), 1, 'should add the import line')
    }
    const h = setup()
    const text = '# Mine\r\n@AGENTS.md\r\nMore'
    writeFileSync(join(h.dir, 'CLAUDE.md'), text)
    await go(h, claude)
    t.equal(readProject(h, 'CLAUDE.md'), text,
        'should not touch a file that has the import')
})

test('a CLAUDE.md that links to AGENTS.md does not import itself',
    async t => {
        const h = setup()
        writeFileSync(join(h.dir, 'AGENTS.md'), '# Mine\n')
        symlinkSync('AGENTS.md', join(h.dir, 'CLAUDE.md'))
        await go(h, claude)
        splitSection(readProject(h, 'AGENTS.md'))
        t.equal(importLines(h), 0, 'should add no import')
    })

test('without Claude Code, CLAUDE.md is left alone', async t => {
    for (const agent of [undefined, [], ['cursor']]) {
        const h = setup()
        await go(h, { pack: ['praxis'], agent })
        t.ok(!existsSync(join(h.dir, 'CLAUDE.md')), 'should not create it')
        writeFileSync(join(h.dir, 'CLAUDE.md'), '# Mine')
        await go(h, { pack: ['praxis'], agent })
        t.equal(readProject(h, 'CLAUDE.md'), '# Mine',
            'should not change it')
    }
})

test('neither agent file is written on cancel, or non-TTY without --yes',
    async t => {
        for (const opts of [{ consent: 'cancel' }, { isTTY: false }]) {
            const h = setup(opts)
            await go(h, claude)
            t.deepEqual(readdirSync(h.dir), [], 'should create nothing')
            for (const name of ['AGENTS.md', 'CLAUDE.md']) {
                writeFileSync(join(h.dir, name), '# Mine')
            }
            await go(h, claude)
            for (const name of ['AGENTS.md', 'CLAUDE.md']) {
                t.equal(readProject(h, name), '# Mine',
                    `should not change ${name}`)
            }
        }
    })

test('consent "skills only" still writes both agent files', async t => {
    const h = setup({ consent: 'skills-only' })
    await go(h, claude)
    splitSection(readProject(h, 'AGENTS.md'))
    t.equal(importLines(h), 1, 'should write CLAUDE.md')
})

/**
 * Runs with bombadil as the only pack, where it can't be used. Each one
 * makes a new project.
 */
const UNUSED_RUNS:[string, () => Harness, InitAnswers][] = [
    ['no package.json', () => setup({ ghReady: true }),
        { pack: ['bombadil'], yes: true }],
    ['no build for the platform', () => setup({
        files: ['package.json'],
        platform: 'darwin',
        arch: 'x64',
        ghReady: true,
    }), { pack: ['bombadil'], yes: true }],
    ['--no-npm', () => setup({ files: ['package.json'], ghReady: true }),
        { pack: ['bombadil'], yes: true, noNpm: true }],
    ['"skills only" at the prompt', () => setup({
        files: ['package.json'],
        consent: 'skills-only',
        labels: 'create',
        ghReady: true,
    }), { pack: ['bombadil'] }],
]

test('with no pack in use, AGENTS.md is not created', async t => {
    for (const [name, project, answers] of UNUSED_RUNS) {
        const h = project()
        const res = await go(h, answers)
        t.ok(res.ok, `${name}: should succeed`)
        t.ok(!existsSync(join(h.dir, 'AGENTS.md')),
            `${name}: should not create AGENTS.md`)
    }
})

test('with no pack in use, a section from an earlier run is kept',
    async t => {
        for (const [name, project, answers] of UNUSED_RUNS) {
            const h = project()
            const path = join(h.dir, 'AGENTS.md')
            writeFileSync(path, '# Mine\r\n')
            // Hegel also installs the research skill, which has notes of
            // its own in a section even when no pack is in use.
            await go(h, { pack: ['hegel'], tracker: 'local', yes: true })
            splitSection(readProject(h, 'AGENTS.md'))
            const before = readFileSync(path)
            await go(h, { ...answers, tracker: 'github' })
            t.ok(readFileSync(path).equals(before),
                `${name}: should not change a byte`)
        }
    })

test('with no pack in use, CLAUDE.md is left alone', async t => {
    for (const [name, project, answers] of UNUSED_RUNS) {
        const h = project()
        const res = await go(h, { ...answers, agent: ['claude-code'] })
        t.ok(res.ok, `${name}: should succeed`)
        t.ok(!existsSync(join(h.dir, 'CLAUDE.md')),
            `${name}: should not create it`)
        writeFileSync(join(h.dir, 'CLAUDE.md'), '# Mine')
        await go(h, { ...answers, agent: ['claude-code'] })
        t.equal(readProject(h, 'CLAUDE.md'), '# Mine',
            `${name}: should not change it`)
    }
})

test('with no pack in use, the plan and the result write no agent file',
    async t => {
        for (const [name, project, answers] of UNUSED_RUNS) {
            const h = project()
            const printed = capture(h)
            // Where the prompt decides, the plan for "everything" comes
            // first. Only what is printed after the question counts.
            const { prompt } = h.env
            h.env.prompt = (question) => {
                printed.length = 0
                return prompt(question)
            }
            const res = await go(h, {
                ...answers,
                agent: ['claude-code'],
                tracker: 'local',
            })
            t.ok(res.ok, `${name}: should succeed`)
            for (const file of ['AGENTS.md', 'CLAUDE.md']) {
                const lines = printed.filter(line => line.includes(file))
                t.ok(lines.length > 0, `${name}: should mention ${file}`)
                t.ok(lines.every(line => line.startsWith('skip')),
                    `${name}: should not plan to write ${file}`)
                t.ok(!res.finished.some(line => line.includes(file)),
                    `${name}: should not name ${file} as finished`)
            }
        }
    })

test('with no pack in use, the tracker docs and labels still follow --tracker',
    async t => {
        for (const [name, project, answers] of UNUSED_RUNS) {
            for (const tracker of ['local', 'github'] as const) {
                const h = project()
                const res = await go(h, { ...answers, tracker })
                t.ok(res.ok, `${name}: should succeed`)
                t.deepEqual(readdirSync(join(h.dir, 'docs', 'agents')).sort(),
                    TRACKER_DOCS, `${name}: should write the ${tracker} docs`)
                t.deepEqual(createdLabels(h),
                    tracker === 'github' ? TRIAGE_LABELS : [],
                    `${name}: should create labels only for github`)
            }
        }
    })

test('a pack in use next to an unusable one gets both agent files',
    async t => {
        for (const [name, project, answers] of UNUSED_RUNS) {
            const h = project()
            const given = { ...answers, ...claude }
            const section = await sectionFor({
                ...given,
                pack: ['bombadil', 'praxis'],
            }, h)
            t.equal(section, await sectionFor(given, project()),
                `${name}: should write the section of the usable pack`)
            t.equal(importLines(h), 1, `${name}: should write CLAUDE.md`)
        }
    })

test('the agent files come after the tracker docs and before the labels',
    async t => {
        // A file named `docs` stops the tracker docs from being written.
        const h = setup({ files: ['docs'] })
        const failed = await go(h, { ...claude, tracker: 'local' })
            .then(res => !res.ok, () => true)
        t.ok(failed, 'should fail to write the docs')
        t.deepEqual(projectFiles(h), ['docs'],
            'should not have written the agent files before the docs')

        const labels = setup({ ghReady: true })
        const seen:boolean[] = []
        const run = labels.env.run
        labels.env.run = async (cmd) => {
            seen.push(['AGENTS.md', 'CLAUDE.md'].every(name => {
                return existsSync(join(labels.dir, name))
            }))
            return run(cmd)
        }
        await go(labels, { ...claude, tracker: 'github', yes: true })
        t.equal(seen[0], false, 'should not write them before the skills')
        t.equal(seen.at(-1), true, 'should write them before the labels')
    })

test('the plan names both agent files, and skips unchanged ones',
    async t => {
        const h = setup()
        const printed = capture(h)
        const linesFor = (name:string) => {
            return printed.filter(line => line.includes(` ${name}`))
        }
        await go(h, claude)
        for (const name of ['AGENTS.md', 'CLAUDE.md']) {
            t.equal(linesFor(name).length, 1, `should list ${name}`)
            t.ok(!linesFor(name)[0]?.startsWith('skip'),
                `should not skip ${name}`)
        }
        printed.length = 0
        await go(h, claude)
        for (const name of ['AGENTS.md', 'CLAUDE.md']) {
            t.ok(linesFor(name)[0]?.startsWith('skip'),
                `should skip ${name} when nothing changes`)
        }
    })

/** Make the command at `index` fail and do nothing, counting from 0. */
function failAt (h:Harness, index:number) {
    const run = h.env.run
    h.env.run = async (cmd) => {
        if (h.calls.length !== index) return run(cmd)
        h.calls.push(cmd)
        return { code: 7 }
    }
}

test('a failing command stops the run, whichever command it is',
    async t => {
        const commands = [
            'inanna-malick/agent-skills',
            'hegeldev/hegel-skill',
            'antithesishq/antithesis-skills',
            'npm install --save-dev @hegeldev/hegel @antithesishq/bombadil',
            `${BOMBADIL_SETUP} --agent claude`,
        ]
        for (const [i, command] of commands.entries()) {
            const h = setup({ files: ['package.json'], ghReady: true })
            failAt(h, i)
            const res = await go(h, {
                pack: ['praxis', 'hegel', 'bombadil'],
                agent: ['claude-code'],
                tracker: 'github',
                yes: true,
            })
            t.ok(!res.ok, `should fail when this fails: ${command}`)
            t.deepEqual(summary(h.calls), commands.slice(0, i + 1),
                'should run no later command')
            t.deepEqual(projectFiles(h), ['package.json'],
                'should write no files')
        }
    })

test('a failed command prints which steps finished and which remain',
    async t => {
        const steps = [
            'inanna-malick/agent-skills',
            'hegeldev/hegel-skill',
            'antithesishq/antithesis-skills',
            'npm install --save-dev @hegeldev/hegel',
            'docs/agents/domain.md',
            'AGENTS.md',
            'GitHub labels',
        ]
        // The first command, one in the middle, and the last one.
        for (const failing of [0, 1, 3]) {
            const h = setup({ files: ['package.json'], ghReady: true })
            // Already there, so it is neither finished nor remaining.
            writeCustomDoc(h, 'triage-labels.md')
            failAt(h, failing)
            const printed = capture(h)
            const run = h.env.run
            h.env.run = async (cmd) => {
                // Drop the plan, which names every step too.
                printed.length = 0
                return run(cmd)
            }
            await go(h, {
                pack: ['praxis', 'hegel'],
                tracker: 'github',
                yes: true,
            })
            const lineOf = (step:string) => {
                return printed.findLastIndex(line => line.includes(step))
            }
            t.deepEqual(steps.filter(step => lineOf(step) === -1), [],
                'should name every step')
            const failed = lineOf(steps[failing])
            t.deepEqual(steps.filter(step => lineOf(step) < failed),
                steps.slice(0, failing),
                'should list only the finished steps before the failed one')
            t.equal(lineOf('triage-labels.md'), -1,
                'should leave out a step with nothing to do')
        }
    })

/** Steps of a praxis and hegel run with the github tracker, in order. */
const STEP_NAMES = [
    'inanna-malick/agent-skills',
    'hegeldev/hegel-skill',
    'antithesishq/antithesis-skills',
    'npm install --save-dev @hegeldev/hegel',
    'docs/agents/issue-tracker.md',
    'docs/agents/triage-labels.md',
    'docs/agents/domain.md',
    'AGENTS.md',
    'GitHub labels',
]

/** The step each line of a result names, or the line if it names none. */
function stepNames (lines:string[]):string[] {
    return lines.map(line => {
        return STEP_NAMES.find(name => line.includes(name)) ?? line
    })
}

const ALL_STEPS:InitAnswers = { pack: ['praxis', 'hegel'], tracker: 'github' }

test('the result of a failed run names the finished and remaining steps',
    async t => {
        // Already there, so it is neither finished nor remaining.
        const skipped = 'docs/agents/triage-labels.md'
        const steps = STEP_NAMES.filter(name => name !== skipped)
        // The first command, one in the middle, and the last one.
        for (const failing of [0, 1, 3]) {
            const h = setup({ files: ['package.json'], ghReady: true })
            writeCustomDoc(h, 'triage-labels.md')
            failAt(h, failing)
            const res = await go(h, { ...ALL_STEPS, yes: true })
            t.ok(!res.ok, 'should fail')
            t.deepEqual(stepNames(res.finished), steps.slice(0, failing),
                'should name the steps before the failed one as finished')
            t.deepEqual(stepNames(res.remaining), steps.slice(failing),
                'should name the failed step and the later ones as remaining')
        }
    })

test('the result of a successful run has no remaining steps', async t => {
    const h = setup({ files: ['package.json'], ghReady: true })
    const res = await go(h, { ...ALL_STEPS, yes: true })
    t.ok(res.ok, 'should succeed')
    t.deepEqual(stepNames(res.finished), STEP_NAMES,
        'should name every step as finished')
    t.deepEqual(res.remaining, [], 'should have nothing remaining')
})

test('a run that carries nothing out has every step remaining', async t => {
    const runs:[string, Harness, InitAnswers][] = [
        ['cancelled', setup({ consent: 'cancel' }), ALL_STEPS],
        ['not a TTY', setup({ isTTY: false }), ALL_STEPS],
    ]
    for (const [name, h, answers] of runs) {
        writeFileSync(join(h.dir, 'package.json'), '{}')
        const res = await go(h, answers)
        t.deepEqual(res.finished, [], `${name}: should finish nothing`)
        // gh is not ready here, so there are no labels to create.
        t.deepEqual(stepNames(res.remaining), STEP_NAMES.slice(0, -1),
            `${name}: should name every step as remaining`)
    }
})

/**
 * Make every `skills add` leave something out and still exit 0. Each path
 * is a skill's folder, or a file in one, relative to the project.
 */
function leaveOut (h:Harness, ...paths:string[]) {
    const run = h.env.run
    h.env.run = async (cmd) => {
        const res = await run(cmd)
        if (!isSkillsAdd(cmd)) return res
        for (const path of paths) {
            rmSync(join(h.dir, path), { recursive: true, force: true })
        }
        return res
    }
}

test('a skills add that leaves a skill out stops the run', async t => {
    // From the second of three sources, so there is a step before it.
    const h = setup({ files: ['package.json'], ghReady: true })
    leaveOut(h, '.agents/skills/hegel-review')
    const res = await go(h, {
        ...ALL_STEPS,
        agent: ['claude-code'],
        yes: true,
    })
    t.ok(!res.ok, 'should fail')
    t.deepEqual(stepNames(res.finished), STEP_NAMES.slice(0, 1),
        'should not name the skills add as finished')
    t.equal(stepNames(res.remaining)[0], STEP_NAMES[1],
        'should name the skills add first in the remaining steps')
    t.deepEqual(summary(h.calls), STEP_NAMES.slice(0, 2),
        'should run no later command')
    t.deepEqual(projectFiles(h), ['package.json'], 'should write no files')
})

test('the report names the skills that skills add left out', async t => {
    const h = setup()
    const left = ['root-and-branch', 'write-plans']
    leaveOut(h, ...left.map(skill => `.agents/skills/${skill}`))
    const printed = capture(h)
    const run = h.env.run
    h.env.run = async (cmd) => {
        // Drop the plan, which names every skill too.
        printed.length = 0
        return run(cmd)
    }
    await go(h, { pack: ['praxis'] })
    const report = printed.join('\n')
    t.deepEqual(praxisSkills.filter(skill => report.includes(skill)), left,
        'should name each missing skill and none that is in place')
})

test('a skill folder with no SKILL.md is not in place', async t => {
    const h = setup()
    leaveOut(h, '.agents/skills/write-plans/SKILL.md')
    const res = await go(h, { pack: ['praxis'] })
    t.ok(existsSync(join(h.dir, '.agents/skills/write-plans')),
        'should leave the folder there')
    t.ok(!res.ok, 'should fail')

    await go(h, { pack: ['praxis'] })
    t.deepEqual(flagValues(h.calls[1]?.args ?? [], '--skill'),
        ['write-plans'], 'should ask for the skill again on a rerun')
})

test('a skill must be in place for every known agent', async t => {
    const h = setup()
    leaveOut(h, '.claude/skills/write-plans')
    const res = await go(h, { pack: ['praxis'], agent: ['claude-code'] })
    t.deepEqual(skillsIn(h), praxisSkills,
        'should have every skill in the shared folder')
    t.ok(!res.ok, 'should fail when Claude Code lacks one')

    const unknown = setup()
    const { ok } = await go(unknown, {
        pack: ['praxis'],
        agent: ['not-an-agent'],
    })
    t.ok(ok, 'should not check an agent the skills package does not know')
})

test('a forced reinstall that leaves a skill out fails', async t => {
    const h = setup()
    installSkills(h, praxisSkills)
    leaveOut(h, '.agents/skills/write-plans')
    const res = await go(h, { pack: ['praxis'], force: true })
    t.ok(!res.ok, 'should fail')
    t.equal(res.finished.length, 0, 'should finish nothing')
    t.equal(h.calls.length, 1, 'should run one command')
})

test('a bundled skills add that leaves its skill out fails', async t => {
    const h = setup()
    leaveOut(h, '.agents/skills/proptest-campaign')
    const res = await go(h, { pack: ['campaign'] })
    t.ok(!res.ok, 'should fail')
    t.equal(res.finished.length, 1, 'should finish only the pinned source')
    t.ok(res.remaining[0].includes(bundledDir) &&
        res.remaining[0].includes('proptest-campaign'),
    'should start with the bundled step and name the missing skill')
    t.deepEqual(projectFiles(h), [], 'should write no files')
})

test('a bundle folder without the skill fails the run', async t => {
    const h = setup()
    h.env.skillsDir = join(h.dir, 'not-there')
    const res = await go(h, { pack: ['campaign'] })
    t.ok(!res.ok, 'should fail')
    t.deepEqual(skillsIn(h), pinnedCampaignSkills,
        'should install only the skills of the pinned source')
})

test('a bundled skills add that exits non-zero fails the run', async t => {
    const h = setup()
    failAt(h, 1)
    const printed = capture(h)
    const run = h.env.run
    h.env.run = async (cmd) => {
        // Drop the plan, which names the step too.
        printed.length = 0
        return run(cmd)
    }
    const res = await go(h, { pack: ['campaign'] })
    t.ok(!res.ok, 'should fail')
    t.equal(fromBundle(h.calls).length, 1, 'should fail at the bundle')
    t.ok(res.remaining[0].includes(bundledDir),
        'should have the bundled step first in what remains')
    t.ok(printed.some(line => line.includes(bundledDir)),
        'should name the step in the report')
})
