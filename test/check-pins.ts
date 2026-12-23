import { test } from '@substrate-system/tapzero'
import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSkill, run, siblingLinks } from '../scripts/check-pins.js'

// Compiled to dist/test/index.js, so the package root is two levels up.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
// Links to alpha from SKILL.md, to beta from references/guide.md, and to
// gamma from references/lang/nested.md
const folder = join(root, 'test', 'fixtures', 'skills', 'root-skill')

test('check passes when the links match the dependency set', t => {
    const drift = checkSkill(folder, {
        dependencies: ['alpha', 'beta', 'gamma'],
        ignoredLinks: [],
    })
    t.deepEqual(drift, { undeclared: [], missing: [] }, 'should be no drift')
})

test('an undeclared link fails the check by name', t => {
    const drift = checkSkill(folder, {
        dependencies: ['beta', 'gamma'],
        ignoredLinks: [],
    })
    t.deepEqual(drift.undeclared, ['alpha'], 'should name the skill')
})

test('a dependency with no link fails the check by name', t => {
    const drift = checkSkill(folder, {
        dependencies: ['alpha', 'beta', 'gamma', 'not-linked'],
        ignoredLinks: [],
    })
    t.deepEqual(drift.missing, ['not-linked'], 'should name the skill')
})

test('an ignored link does not fail the check', t => {
    const drift = checkSkill(folder, {
        dependencies: ['beta', 'gamma'],
        ignoredLinks: ['alpha'],
    })
    t.deepEqual(drift, { undeclared: [], missing: [] }, 'should be no drift')
})

test('links are found in SKILL.md and in every references file', t => {
    t.deepEqual(siblingLinks(folder), ['alpha', 'beta', 'gamma'],
        'should find each sibling once, and not the skill itself')
})

const HEADS:Record<string, string> = {
    'inanna-malick/agent-skills': 'a'.repeat(40),
    'hegeldev/hegel-skill': 'b'.repeat(40),
    'antithesishq/antithesis-skills': 'c'.repeat(40),
}

const INANNA = 'inanna-malick/agent-skills'
const HEGEL = 'hegeldev/hegel-skill'
const ANTITHESIS = 'antithesishq/antithesis-skills'

/** Text of each file in a folder, by path from the folder. */
type Files = Record<string, string>

/** Skill folders in one source, by path from its root. */
type Folders = Record<string, Files>

/** A skill whose SKILL.md links to the given siblings. */
function skill (...links:string[]):Files {
    return {
        'SKILL.md': links.map(link => `[x](../${link}/SKILL.md)`).join('\n'),
    }
}

function writeFiles (folder:string, files:Files) {
    mkdirSync(folder, { recursive: true })
    for (const [path, text] of Object.entries(files)) {
        const file = join(folder, path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
}

const CAMPAIGN_LINKS = [
    'proptest-praxis',
    'mutation-challenger',
    'root-and-branch',
    'write-agent-prompts',
    'write-reports',
]

/** Every skill the manifest names, laid out as in the real sources. */
const UPSTREAM:Record<string, Folders> = {
    [INANNA]: {
        'skills/proptest-campaign': {
            ...skill(...CAMPAIGN_LINKS),
            'references/methods.md': 'Methods',
        },
        'skills/proptest-praxis': skill(
            'mutation-challenger',
            'root-and-branch',
            'proptest-campaign'
        ),
        'skills/mutation-challenger': skill(),
        'skills/root-and-branch': skill(),
        'skills/write-agent-prompts': skill(),
        'skills/write-reports': skill(),
        'skills/write-plans': skill(),
    },
    [HEGEL]: {
        'skills/hegel': skill(),
        'skills/hegel-review': skill(),
    },
    [ANTITHESIS]: {
        'antithesis-research': skill(),
    },
}

/** The commit the fork was taken from, which is not the current pin. */
const FORKED_AT = 'd'.repeat(40)

/** Path of the forked folder in its source. */
const FORKED = 'skills/proptest-campaign'

/** The upstream sources, with some folders of one of them replaced. */
function upstreamWith (repo:string, folders:Folders) {
    return { ...UPSTREAM, [repo]: { ...UPSTREAM[repo], ...folders } }
}

/** The upstream sources, with one folder of one of them removed. */
function upstreamWithout (repo:string, path:string) {
    const { [path]: _, ...rest } = UPSTREAM[repo]
    return { ...UPSTREAM, [repo]: rest }
}

/**
 * Run the script on temp copies of the manifest and the bundled skills,
 * with git faked.
 */
function runScript (opts:{
    bump:boolean;
    heads?:Record<string, string>;
    upstream?:Record<string, Folders>;
    /** Files of the bundled campaign skill, in place of the real ones */
    bundled?:Files;
    /** Where the record says the forked folder is */
    forkedPath?:string;
}) {
    const dir = mkdtempSync(join(tmpdir(), 'proptest-pins-'))
    const manifestPath = join(dir, 'manifest.ts')
    const before = readFileSync(join(root, 'src', 'manifest.ts'), 'utf8')
    writeFileSync(manifestPath, before)
    const upstream = opts.upstream ?? UPSTREAM
    for (const [repo, folders] of Object.entries(upstream)) {
        for (const [path, files] of Object.entries(folders)) {
            writeFiles(join(dir, repo, path), files)
        }
    }
    const skillsDir = join(dir, 'bundle')
    const bundled = join(skillsDir, 'proptest-campaign')
    if (opts.bundled) {
        writeFiles(bundled, opts.bundled)
    } else {
        cpSync(join(root, 'src', 'skills', 'proptest-campaign'), bundled,
            { recursive: true })
    }
    writeFileSync(join(skillsDir, 'upstream.json'), JSON.stringify({
        repo: INANNA,
        sha: FORKED_AT,
        path: opts.forkedPath ?? FORKED,
        files: Object.fromEntries(
            Object.entries(UPSTREAM[INANNA][FORKED]).map(([path, text]) => [
                path,
                createHash('sha256').update(text).digest('hex'),
            ])
        ),
    }))
    const fetched:Record<string, string> = {}
    const printed:string[] = []
    const attempt = () => run({
        bump: opts.bump,
        manifestPath,
        skillsDir,
        headOf: repo => (opts.heads ?? HEADS)[repo],
        fetchSource: ({ repo, sha }) => {
            fetched[repo] = sha
            return join(dir, repo)
        },
        print: line => { printed.push(line) },
    })
    const count = (...names:string[]) => printed.filter(line => (
        names.every(name => line.split(/[\s:,]+/).includes(name))
    )).length
    return {
        attempt,
        before,
        fetched,
        /** Whether one printed line has all of the given names in it */
        names: (...names:string[]) => count(...names) > 0,
        /** How many printed lines have all of the given names in them */
        count,
        manifest: () => readFileSync(manifestPath, 'utf8'),
    }
}

/** Each source's pin, read from the text of a manifest. */
function pins (manifest:string):Record<string, string> {
    return Object.fromEntries(
        [...manifest.matchAll(/repo: '(.+)',\s+sha: '(.+)'/g)]
            .map(([, repo, sha]) => [repo, sha])
    )
}

test('bump moves every pin, then checks at the new pins', t => {
    const script = runScript({ bump: true })
    t.equal(script.attempt(), true, 'should pass the check')
    t.deepEqual(pins(script.manifest()), HEADS, 'should move every pin')
    t.deepEqual(script.fetched, HEADS,
        'should fetch every source at its new pin')
})

test('bump over a change to the forked folder fails', t => {
    const script = runScript({
        bump: true,
        upstream: upstreamWith(INANNA, {
            'skills/proptest-campaign': skill('new-skill'),
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-campaign', FORKED_AT, HEADS[INANNA]),
        'should name the commit in the record and the new pin')
    t.deepEqual(pins(script.manifest()), HEADS, 'should keep the new pins')
})

test('bump writes nothing when a head is not a full SHA', t => {
    const script = runScript({
        bump: true,
        heads: { ...HEADS, 'antithesishq/antithesis-skills': 'ccccccc' },
    })
    t.throws(() => script.attempt(), /./, 'should throw')
    t.equal(script.manifest(), script.before, 'should not change the file')
})

test('without bump, the check leaves the manifest alone', t => {
    const script = runScript({ bump: false })
    t.equal(script.attempt(), true, 'should pass the check')
    t.deepEqual(script.fetched, pins(script.before),
        'should fetch every source at its pin')
    t.equal(script.manifest(), script.before, 'should not change the file')
})

test('a missing dependency fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(INANNA, 'skills/write-reports'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('write-reports', INANNA),
        'should name the skill and its source')
})

test('a missing extra skill fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(INANNA, 'skills/write-plans'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('write-plans', INANNA),
        'should name the skill and its source')
})

test('a missing root skill fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(INANNA, 'skills/proptest-praxis'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-praxis', INANNA),
        'should name the skill and its source')
})

test('a missing skill of an Antithesis pack fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(HEGEL, 'skills/hegel-review'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('hegel-review', HEGEL),
        'should name the skill and its source')
})

test('a missing shared skill of a provider fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(ANTITHESIS, 'antithesis-research'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('antithesis-research', ANTITHESIS),
        'should name the skill and its source')
})

test('a source can keep its skills at its root or under skills', t => {
    const swapped = Object.fromEntries(
        Object.entries(UPSTREAM).map(([repo, folders]) => [
            repo,
            Object.fromEntries(
                Object.entries(folders).map(([path, files]) => [
                    path.startsWith('skills/') ?
                        path.slice('skills/'.length) :
                        `skills/${path}`,
                    files,
                ])
            ),
        ])
    )
    t.equal(runScript({ bump: false }).attempt(), true,
        'should pass with the layouts of the real sources')
    const other = runScript({
        bump: false,
        upstream: swapped,
        forkedPath: 'proptest-campaign',
    })
    t.equal(other.attempt(), true,
        'should pass with each source in the other layout')
})

test('a folder with no SKILL.md counts as a missing skill', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(HEGEL, { 'skills/hegel': {} }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('hegel', HEGEL),
        'should name the skill and its source')
})

test('a bump that fails for a missing skill keeps the new pins', t => {
    const script = runScript({
        bump: true,
        upstream: upstreamWithout(HEGEL, 'skills/hegel-review'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.deepEqual(pins(script.manifest()), HEADS, 'should keep the new pins')
})

test('a new link in a root skill fails the check by name', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, {
            'skills/proptest-praxis': skill(
                'mutation-challenger',
                'root-and-branch',
                'new-skill'
            ),
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-praxis', 'new-skill'),
        'should name the root skill and the link')
})

test('a dependency its root skill does not link to fails the check', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, {
            'skills/proptest-praxis': skill('mutation-challenger'),
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-praxis', 'root-and-branch'),
        'should name the root skill and the dependency')
})

test('a new link in the bundled skill fails the check by name', t => {
    const script = runScript({
        bump: false,
        bundled: skill(...CAMPAIGN_LINKS, 'new-skill'),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-campaign', 'new-skill'),
        'should name the bundled skill and the link')
})

test('a dependency the bundled skill does not link to fails', t => {
    const script = runScript({
        bump: false,
        bundled: skill(...CAMPAIGN_LINKS.filter(link => (
            link !== 'write-reports'
        ))),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('proptest-campaign', 'write-reports'),
        'should name the bundled skill and the dependency')
})

/** Files of the forked folder upstream, as the record has them. */
const RECORDED = UPSTREAM[INANNA][FORKED]

test('new links in the forked folder are a change, not drift', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, {
            [FORKED]: { ...RECORDED, ...skill('new-skill') },
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(!script.names('proptest-campaign', 'new-skill'),
        'should not report the link')
    t.ok(script.names('proptest-campaign', FORKED_AT),
        'should report the folder')
})

test('a file changed in the forked folder fails the check', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, {
            [FORKED]: { ...RECORDED, 'references/methods.md': 'Other' },
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names(FORKED_AT, pins(script.before)[INANNA]),
        'should name the commit in the record and the pin')
    t.ok(script.names('references/methods.md'), 'should name the file')
    t.ok(!script.names('SKILL.md'), 'should not name an unchanged file')
})

test('a file added to the forked folder fails the check', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, {
            [FORKED]: { ...RECORDED, 'agents/new.yaml': 'New' },
        }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('agents/new.yaml'), 'should name the file')
})

test('a file removed from the forked folder fails the check', t => {
    const { 'references/methods.md': _, ...rest } = RECORDED
    const script = runScript({
        bump: false,
        upstream: upstreamWith(INANNA, { [FORKED]: rest }),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.ok(script.names('references/methods.md'), 'should name the file')
})

test('a forked folder that is gone is reported once', t => {
    const script = runScript({
        bump: false,
        upstream: upstreamWithout(INANNA, FORKED),
    })
    t.equal(script.attempt(), false, 'should fail the check')
    t.equal(script.count('proptest-campaign', INANNA), 1,
        'should name the skill and its source in one line')
    t.ok(script.names(FORKED_AT, pins(script.before)[INANNA]),
        'should name the commit in the record and the pin')
})
