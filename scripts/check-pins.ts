/**
 * Maintainer script, not shipped to users. Checks that every skill the
 * manifest names exists in its source at the pin, that each root skill's
 * dependency set matches its links, and that upstream has not changed the
 * folder the bundled skill was forked from. With --bump, first moves every
 * source's pin to its latest commit.
 *
 * Run by node directly, so imports of local files must end in `.ts`.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
    PACKS,
    PROVIDERS,
    SOURCES,
    isBinaryPack,
    packSkills,
    type AntithesisPack,
    type RootedPack,
    type Source,
    type SourceId,
} from '../src/manifest.ts'

/** The parts of a rooted pack that the check compares with its links. */
export interface DeclaredLinks {
    dependencies:string[];
    ignoredLinks:string[];
}

export interface Drift {
    /** Linked, but neither a dependency nor an ignored link */
    undeclared:string[];
    /** Declared as a dependency, but not linked */
    missing:string[];
}

/** A relative path to some SKILL.md, in a link or in plain text. */
const SKILL_LINK = /(?:\.\.?\/)+[\w./-]*SKILL\.md/g

/** A skill's SKILL.md and every markdown file under references/. */
function markdownFiles (skill:string):string[] {
    const references = join(skill, 'references')
    const names = existsSync(references) ?
        readdirSync(references, { recursive: true, encoding: 'utf8' }) :
        []
    return [
        join(skill, 'SKILL.md'),
        ...names.filter(name => name.endsWith('.md'))
            .map(name => join(references, name)),
    ]
}

/** Names of the sibling skills whose SKILL.md a skill folder links to. */
export function siblingLinks (folder:string):string[] {
    const skill = resolve(folder)
    const siblings = dirname(skill)
    const found = new Set<string>()
    for (const file of markdownFiles(skill)) {
        const text = readFileSync(file, 'utf8')
        for (const [path] of text.matchAll(SKILL_LINK)) {
            const target = dirname(resolve(dirname(file), path))
            if (target !== skill && dirname(target) === siblings) {
                found.add(basename(target))
            }
        }
    }
    return [...found].sort()
}

export function checkSkill (folder:string, declared:DeclaredLinks):Drift {
    const { dependencies, ignoredLinks } = declared
    const links = siblingLinks(folder)
        .filter(link => !ignoredLinks.includes(link))
    return {
        undeclared: links.filter(link => !dependencies.includes(link)),
        missing: dependencies.filter(name => !links.includes(name)),
    }
}

export interface ScriptEnv {
    /** Move every pin to its source's latest commit before checking */
    bump:boolean;
    manifestPath:string;
    /** Folder of the bundled skills and their `upstream.json` */
    skillsDir:string;
    /** SHA of the head commit of a repo's default branch */
    headOf:(repo:string) => string;
    /** Fetch a source at its pin. Returns the root of the source. */
    fetchSource:(source:Source) => string;
    print:(line:string) => void;
}

/** Replace the pin of each given source in the manifest's text. */
function rewritePins (manifest:string, sources:Source[]):string {
    return sources.reduce((text, { repo, sha }) => {
        const pin = new RegExp(`(repo: '${repo}',\\s+sha: ')[^']*(')`)
        if (!pin.test(text)) {
            throw new Error(`No pin found for ${repo} in the manifest`)
        }
        return text.replace(pin, (_, before, after) => before + sha + after)
    }, manifest)
}

/** The source at its latest commit. */
function latest ({ repo }:Source, env:ScriptEnv):Source {
    const sha = env.headOf(repo)
    if (!/^[0-9a-f]{40}$/.test(sha)) {
        throw new Error(`Expected a full commit SHA for ${repo}, got "${sha}"`)
    }
    return { repo, sha }
}

/** Compare a root skill's links with its pack. Returns whether they match. */
function checkLinks (
    folder:string,
    pack:RootedPack,
    print:ScriptEnv['print']
):boolean {
    const { undeclared, missing } = checkSkill(folder, pack)
    for (const name of undeclared) {
        print(`${pack.root}: links to ${name}, which is neither a ` +
            'dependency nor an ignored link')
    }
    for (const name of missing) {
        print(`${pack.root}: does not link to its dependency ${name}`)
    }
    if (undeclared.length || missing.length) return false
    print(`${pack.root}: ok`)
    return true
}

/**
 * A skill's folder in a fetched source, if it is there. Some sources keep
 * their skills under `skills`, others at the root.
 */
function findSkill (source:string, name:string):string|undefined {
    return [join(source, 'skills', name), join(source, name)]
        .find(folder => existsSync(join(folder, 'SKILL.md')))
}

/** Whether a skill of a pack ships in this package. */
function isBundled (pack:RootedPack|AntithesisPack, name:string):boolean {
    return pack.provider === 'inanna-malick' && pack.bundled.includes(name)
}

/** What `upstream.json` says about the folder a skill was forked from. */
interface ForkRecord extends Source {
    /** Path of the folder in the source */
    path:string;
    /** SHA-256 of each file's content, by path from the folder */
    files:Record<string, string>;
}

/** SHA-256 of each file in a folder, by path from the folder. */
function hashFiles (folder:string):Record<string, string> {
    const entries = readdirSync(folder, {
        recursive: true,
        withFileTypes: true,
    })
    return Object.fromEntries(
        entries.filter(entry => !entry.isDirectory()).map(entry => {
            const file = join(entry.parentPath, entry.name)
            const hash = createHash('sha256').update(readFileSync(file))
            return [relative(folder, file), hash.digest('hex')]
        })
    )
}

/**
 * Compare the folder a bundled skill was forked from with the record of
 * it. Returns whether they match.
 */
function checkFork (
    name:string,
    fetched:string,
    pin:Source,
    env:ScriptEnv
):boolean {
    const record:ForkRecord = JSON.parse(
        readFileSync(join(env.skillsDir, 'upstream.json'), 'utf8')
    )
    const advice = `Compare ${record.sha} with ${pin.sha}, bring over ` +
        'what is wanted, then update src/skills/upstream.json.'
    const folder = join(fetched, record.path)
    if (!existsSync(folder)) {
        env.print(`${name}: ${pin.repo} no longer has the folder it was ` +
            `forked from, ${record.path}. ${advice}`)
        return false
    }
    const files = hashFiles(folder)
    const changed = [
        ...new Set([...Object.keys(record.files), ...Object.keys(files)]),
    ].filter(path => files[path] !== record.files[path]).sort()
    if (!changed.length) return true
    env.print(`${name}: ${pin.repo} changed the folder it was forked ` +
        `from, ${record.path}. ${advice}`)
    for (const path of changed) {
        env.print(files[path] ?
            `  ${path}: SHA-256 is now ${files[path]}` :
            `  ${path}: removed`)
    }
    return false
}

/** The skills the manifest gets from one source, each listed once. */
function namedSkills (id:SourceId):string[] {
    const packs = Object.values(PACKS).flatMap(pack => (
        !isBinaryPack(pack) && pack.source === id ?
            packSkills(pack).filter(name => !isBundled(pack, name)) :
            []
    ))
    const shared = Object.values(PROVIDERS).flatMap(provider => (
        provider.shared?.source === id ? provider.shared.skills : []
    ))
    return [...new Set([...packs, ...shared])]
}

/** Returns whether every source passed the check. */
export function run (env:ScriptEnv):boolean {
    // The manifest module is already loaded with the old pins, so new pins
    // are passed along here instead of being read back from the file.
    const bumped = new Map<string, Source>()
    if (env.bump) {
        for (const source of Object.values(SOURCES)) {
            bumped.set(source.repo, latest(source, env))
        }
        const manifest = readFileSync(env.manifestPath, 'utf8')
        writeFileSync(env.manifestPath,
            rewritePins(manifest, [...bumped.values()]))
        for (const { repo, sha } of bumped.values()) {
            env.print(`pinned ${repo} to ${sha}`)
        }
    }

    let ok = true
    for (const id of Object.keys(SOURCES) as SourceId[]) {
        const pinned = SOURCES[id]
        const pin = bumped.get(pinned.repo) ?? pinned
        const fetched = env.fetchSource(pin)
        for (const name of namedSkills(id)) {
            if (findSkill(fetched, name)) continue
            env.print(`${pinned.repo}: has no skill named ${name}`)
            ok = false
        }
        for (const pack of Object.values(PACKS)) {
            if (pack.provider !== 'inanna-malick') continue
            if (pack.source !== id) continue
            const forked = isBundled(pack, pack.root)
            if (forked && !checkFork(pack.root, fetched, pin, env)) {
                ok = false
            }
            const folder = forked ?
                join(env.skillsDir, pack.root) :
                findSkill(fetched, pack.root)
            // Already reported as missing
            if (!folder) continue
            if (!checkLinks(folder, pack, env.print)) ok = false
        }
    }
    return ok
}

function git (...args:string[]):string {
    return execFileSync('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
    })
}

function githubUrl (repo:string):string {
    return `https://github.com/${repo}`
}

/** Run with real git, using a temp folder that is removed at the end. */
function main ():void {
    const { values } = parseArgs({
        options: { bump: { type: 'boolean', default: false } },
    })
    const temp = mkdtempSync(join(tmpdir(), 'proptest-pins-'))
    try {
        const ok = run({
            bump: values.bump,
            manifestPath: fileURLToPath(
                new URL('../src/manifest.ts', import.meta.url)
            ),
            skillsDir: fileURLToPath(
                new URL('../src/skills', import.meta.url)
            ),
            headOf: repo => git('ls-remote', githubUrl(repo), 'HEAD')
                .split(/\s/)[0],
            fetchSource: ({ repo, sha }) => {
                const dir = join(temp, repo)
                git('init', '--quiet', dir)
                git('-C', dir, 'fetch', '--quiet', '--depth', '1',
                    githubUrl(repo), sha)
                git('-C', dir, 'checkout', '--quiet', 'FETCH_HEAD')
                return dir
            },
            print: line => console.log(line),
        })
        if (!ok) process.exitCode = 1
    } finally {
        rmSync(temp, { recursive: true, force: true })
    }
}

// Not `import.meta.main`, which is also true in the bundled tests.
if (basename(process.argv[1] ?? '') === 'check-pins.ts') main()
