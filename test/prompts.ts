import { test } from '@substrate-system/tapzero'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selectAnswers } from '../src/prompts.js'
import type {
    Answer,
    Choice,
    InitAnswers,
    InitEnv,
    PromptFn,
    Question,
} from '../src/init.js'

type Topic = 'providers'|'antithesis'|'inanna-malick'|'claude'|'tracker'

/** Questions are told apart by the answers they offer, not the wording. */
function topic (question:Question):Topic {
    if (question.kind === 'confirm') return 'claude'
    const values = question.choices.map(c => c.value)
    if (values.includes('inanna-malick')) return 'providers'
    if (values.includes('hegel')) return 'antithesis'
    if (values.includes('campaign')) return 'inanna-malick'
    return 'tracker'
}

interface Harness {
    dir:string;
    /** Every question asked, in order */
    questions:Question[];
    /** The topic of every question asked, in order */
    topics:() => Topic[];
    find:(wanted:Topic) => Question|undefined;
    select:(flags?:InitAnswers) => Promise<InitAnswers>;
}

function setup (opts:{
    script?:Partial<Record<Topic, Answer>>;
    env?:Partial<InitEnv>;
    /** Text of the project's `package.json`. `null` for no file. */
    packageJson?:string|null;
    /** Folders to create in the project */
    folders?:string[];
} = {}):Harness {
    const dir = mkdtempSync(join(tmpdir(), 'proptest-prompts-'))
    const { packageJson = '{}' } = opts
    if (packageJson !== null) {
        writeFileSync(join(dir, 'package.json'), packageJson)
    }
    for (const folder of opts.folders ?? []) {
        mkdirSync(join(dir, folder), { recursive: true })
    }

    const script:Record<Topic, Answer> = {
        providers: ['antithesis', 'inanna-malick'],
        antithesis: ['hegel', 'bombadil'],
        'inanna-malick': 'campaign',
        claude: false,
        tracker: 'local',
        ...opts.script,
    }
    const questions:Question[] = []
    const prompt = async (question:Question) => {
        questions.push(question)
        return script[topic(question)]
    }
    const env:InitEnv = {
        platform: 'linux',
        arch: 'x64',
        isTTY: true,
        run: async () => ({ code: 0 }),
        prompt: prompt as PromptFn,
        ghReady: async () => false,
        bombadilStatus: async () => undefined,
        hasBrowser: () => true,
        print: () => {},
        templatesDir: '',
        skillsDir: '',
        ...opts.env,
    }
    return {
        dir,
        questions,
        topics: () => questions.map(topic),
        find: wanted => questions.find(q => topic(q) === wanted),
        select: (flags = {}) => selectAnswers(flags, dir, env),
    }
}

test('with no flags every question is asked, in order', async t => {
    // The order of the answers must not decide the order of the questions.
    const h = setup({
        script: { providers: ['inanna-malick', 'antithesis'] },
    })
    await h.select()
    t.deepEqual(h.topics(),
        ['providers', 'antithesis', 'inanna-malick', 'claude', 'tracker'],
        'should ask the five questions in order')
    t.deepEqual(h.questions.map(q => q.kind),
        ['checkbox', 'checkbox', 'select', 'confirm', 'select'],
        'should ask each as the right kind of question')
})

test('a provider that is not chosen gets no packs question', async t => {
    const antithesis = setup({ script: { providers: ['antithesis'] } })
    await antithesis.select()
    t.deepEqual(antithesis.topics(),
        ['providers', 'antithesis', 'claude', 'tracker'],
        'should ask only for Antithesis packs')

    const inanna = setup({ script: { providers: ['inanna-malick'] } })
    await inanna.select()
    t.deepEqual(inanna.topics(),
        ['providers', 'inanna-malick', 'claude', 'tracker'],
        'should ask only for an inanna-malick pack')
})

test('the scripted answers come back in the shape init takes', async t => {
    const all = setup({ script: { claude: true, tracker: 'github' } })
    t.deepEqual(await all.select({ yes: true, force: true }), {
        pack: ['hegel', 'bombadil', 'campaign'],
        agent: ['claude-code'],
        tracker: 'github',
        yes: true,
        force: true,
    }, 'should hold every pack, the agent, the tracker and other flags')

    const one = setup({
        script: {
            providers: ['inanna-malick'],
            'inanna-malick': 'praxis',
            claude: false,
            tracker: 'none',
        },
    })
    t.deepEqual(await one.select(),
        { pack: ['praxis'], agent: [], tracker: 'none' },
        'should name no agent when Claude Code is declined')
})

test('providers and Antithesis packs need at least one choice', async t => {
    const h = setup()
    await h.select()
    for (const wanted of ['providers', 'antithesis'] as const) {
        const question = h.find(wanted)
        t.ok(question?.kind === 'checkbox' && question.required,
            `should require a choice of ${wanted}`)
    }
})

/** What a question starts out with, if it has a default. */
function defaultOf (question?:Question) {
    return question && 'default' in question ? question.default : undefined
}

test('Claude Code defaults to yes when .claude/ exists', async t => {
    const withFolder = setup({ folders: ['.claude'] })
    await withFolder.select()
    t.equal(defaultOf(withFolder.find('claude')), true,
        'should default to yes with the folder')

    const without = setup()
    await without.select()
    t.equal(defaultOf(without.find('claude')), false,
        'should default to no without it')
})

test('the tracker defaults to none only for hegel alone', async t => {
    const cases = [
        { providers: ['antithesis'], packs: ['hegel'], expected: 'none' },
        { providers: ['antithesis'], packs: ['bombadil'], expected: 'local' },
        {
            providers: ['antithesis'],
            packs: ['hegel', 'bombadil'],
            expected: 'local',
        },
        {
            providers: ['antithesis', 'inanna-malick'],
            packs: ['hegel'],
            expected: 'local',
        },
        { providers: ['inanna-malick'], packs: [], expected: 'local' },
    ]
    for (const { providers, packs, expected } of cases) {
        const h = setup({ script: { providers, antithesis: packs } })
        const { pack } = await h.select()
        t.equal(defaultOf(h.find('tracker')), expected,
            `should default to ${expected} for ${pack?.join(' + ')}`)
    }
})

test('packs given by flag skip the provider and pack questions', async t => {
    const h = setup()
    const answers = await h.select({ pack: ['hegel'] })
    t.deepEqual(h.topics(), ['claude', 'tracker'],
        'should ask only about Claude Code and the tracker')
    t.deepEqual(answers.pack, ['hegel'], 'should keep the given pack')
    t.equal(defaultOf(h.find('tracker')), 'none',
        'should take the tracker default from the given pack')
})

test('an agent or tracker given by flag is not asked about', async t => {
    const agent = setup({ script: { claude: true } })
    const withAgent = await agent.select({ agent: ['cursor'] })
    t.deepEqual(agent.topics(),
        ['providers', 'antithesis', 'inanna-malick', 'tracker'],
        'should not ask about Claude Code')
    t.deepEqual(withAgent.agent, ['cursor'], 'should keep the given agent')

    const tracker = setup({ script: { tracker: 'github' } })
    const withTracker = await tracker.select({ tracker: 'none' })
    t.deepEqual(tracker.topics(),
        ['providers', 'antithesis', 'inanna-malick', 'claude'],
        'should not ask about the tracker')
    t.equal(withTracker.tracker, 'none', 'should keep the given tracker')
})

test('nothing is asked when stdin is not a TTY', async t => {
    const h = setup({ env: { isTTY: false } })
    const flags:InitAnswers[] = [{}, { pack: ['praxis'], yes: true }]
    for (const given of flags) {
        t.deepEqual(await h.select(given), given,
            'should return the flags as given')
    }
    t.equal(h.questions.length, 0, 'should ask nothing')
})

/** The choice for a pack, in whichever question offers it. */
function packChoice (h:Harness, pack:string):Choice|undefined {
    return h.questions
        .flatMap(q => (q.kind === 'confirm' ? [] : q.choices))
        .find(c => c.value === pack)
}

test('bombadil is disabled, with a reason, where it can not go', async t => {
    const cases = [
        { packageJson: null },
        { env: { platform: 'darwin', arch: 'x64' } as const },
        { env: { platform: 'win32', arch: 'x64' } as const },
    ]
    for (const opts of cases) {
        const h = setup(opts)
        await h.select()
        t.ok(packChoice(h, 'bombadil')?.disabled,
            'should show bombadil with a reason')
        t.ok(packChoice(h, 'hegel'), 'should offer hegel')
        t.ok(!packChoice(h, 'hegel')?.disabled, 'should not disable hegel')
    }

    const supported = setup()
    await supported.select()
    t.ok(packChoice(supported, 'bombadil'), 'should offer bombadil')
    t.ok(!packChoice(supported, 'bombadil')?.disabled,
        'should not disable bombadil on a supported platform')
})

/** The folders that make skills count as installed. */
const skillFolders = (skills:string[]) => skills.map(skill => (
    join('.agents', 'skills', skill)
))

const praxisSkills = [
    'proptest-praxis',
    'mutation-challenger',
    'root-and-branch',
    'write-plans',
]

/** Values that are already picked or highlighted when a question opens. */
function preselected (question?:Question):string[] {
    if (question?.kind !== 'select') return []
    return [question.default ?? question.choices[0].value]
}

test('installed packs are flagged and not pre-selected', async t => {
    const h = setup({
        folders: skillFolders([...praxisSkills, 'hegel', 'hegel-review']),
        packageJson: JSON.stringify({
            devDependencies: { '@antithesishq/bombadil': '0.9.0' },
        }),
        env: {
            bombadilStatus: async () => JSON.stringify({
                skills: [{ agents: ['codex'], state: 'current' }],
            }),
        },
    })
    await h.select()
    for (const pack of ['praxis', 'hegel', 'bombadil']) {
        t.equal(packChoice(h, pack)?.installed, true,
            `should flag ${pack} as installed`)
        t.ok(!packChoice(h, pack)?.disabled, `should not disable ${pack}`)
    }
    t.ok(packChoice(h, 'campaign'), 'should offer campaign')
    t.ok(!packChoice(h, 'campaign')?.installed,
        'should not flag campaign, which is only partly there')
    t.deepEqual(preselected(h.find('inanna-malick')), ['campaign'],
        'should start on the pack that is not installed')
    t.ok(h.find('antithesis') && !('default' in h.find('antithesis')!),
        'should give the Antithesis packs no default')
})

test('bombadil is flagged only with its package and its skills', async t => {
    const listed = JSON.stringify({
        devDependencies: { '@antithesishq/bombadil': '0.9.0' },
    })
    for (const [packageJson, state, reason] of [
        [listed, 'missing', 'the skills'],
        ['{}', 'current', 'the package.json entry'],
    ]) {
        const h = setup({
            packageJson,
            env: {
                bombadilStatus: async () => JSON.stringify({
                    skills: [{ agents: ['codex'], state }],
                }),
            },
        })
        await h.select()
        t.ok(packChoice(h, 'bombadil'), 'should offer bombadil')
        t.ok(!packChoice(h, 'bombadil')?.installed,
            `should not flag it without ${reason}`)
    }
})

test('no pack is flagged in a project with none installed', async t => {
    const h = setup()
    await h.select()
    for (const pack of ['campaign', 'praxis', 'hegel', 'bombadil']) {
        t.ok(packChoice(h, pack), `should offer ${pack}`)
        t.ok(!packChoice(h, pack)?.installed, `should not flag ${pack}`)
    }
})
