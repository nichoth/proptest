import {
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import {
    basename,
    dirname,
    isAbsolute,
    join,
    relative,
    sep,
} from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    PACKS,
    PACK_NAMES,
    PROVIDERS,
    SOURCES,
    bombadilAgents,
    hasBombadilSkills,
    hasDependency,
    isBinaryPack,
    isBombadilInstalled,
    npmBlocker,
    packBlocker,
    packSkills,
    type BinaryPack,
    type InstallFacts,
    type NpmPackage,
    type Pack,
    type PackName,
    type SourceId,
} from './manifest.js'
import { importAgentsMd, putSection, renderSection } from './agents-md.js'

export const TRACKERS = ['local', 'github', 'none'] as const
export type Tracker = typeof TRACKERS[number]

/** The resolved answers, the same shape as the CLI flags. */
export interface InitAnswers {
    pack?:PackName[];
    /** Issue tracker convention. Leaving it out is the same as `none`. */
    tracker?:Tracker;
    /** Reinstall skills and overwrite generated docs. */
    force?:boolean;
    /** `skills` CLI agent names. `universal` is always included. */
    agent?:string[];
    /** Install skills only. Never run a package manager. */
    noNpm?:boolean;
    yes?:boolean;
}

export interface Command {
    cmd:string;
    args:string[];
    cwd:string;
}

export type Runner = (command:Command) => Promise<{ code:number }>

export type ConsentAnswer = 'everything'|'skills-only'|'cancel'

export interface Choice<V extends string = string> {
    name:string;
    value:V;
    /** Why the choice can't be picked. It is shown, but disabled. */
    disabled?:string;
    /** Marked as installed. It can still be picked. */
    installed?:boolean;
}

/** Pick exactly one choice. */
export interface SelectQuestion<V extends string = string> {
    kind:'select';
    message:string;
    choices:Choice<V>[];
    /** The value highlighted at first. Defaults to the first choice. */
    default?:V;
}

/** Pick any number of choices. None are picked at first. */
export interface CheckboxQuestion<V extends string = string> {
    kind:'checkbox';
    message:string;
    choices:Choice<V>[];
    /** At least one choice must be picked */
    required:boolean;
}

/** A yes/no question. */
export interface ConfirmQuestion {
    kind:'confirm';
    message:string;
    default:boolean;
}

export type Question = SelectQuestion|CheckboxQuestion|ConfirmQuestion

/** What the answer to a kind of question looks like. */
export type AnswerTo<Q extends Question> =
    Q extends SelectQuestion<infer V> ? V :
        Q extends CheckboxQuestion<infer V> ? V[] :
            boolean

export type Answer = string|string[]|boolean

export type PromptFn = <Q extends Question>(
    question:Q
) => Promise<AnswerTo<Q>>

export interface InitEnv {
    platform:NodeJS.Platform;
    arch:string;
    isTTY:boolean;
    run:Runner;
    prompt:PromptFn;
    /**
     * Whether `gh` is installed and logged in. Only called when the
     * tracker is github.
     */
    ghReady:() => Promise<boolean>;
    /**
     * What `bombadil skill status --project --json` prints in a project,
     * or undefined if it can't run. Only called when the bombadil pack is
     * offered or chosen, and nothing disables it.
     */
    bombadilStatus:(projectDir:string) => Promise<string|undefined>;
    /**
     * Whether a Chrome-family browser is installed. Only called when the
     * bombadil pack is chosen.
     */
    hasBrowser:() => boolean;
    /** Folder holding the tracker doc templates. */
    templatesDir:string;
    /** Folder holding the bundled skills, one folder per skill. */
    skillsDir:string;
    /** Where plan and status lines go. Defaults to console.log. */
    print?:(line:string) => void;
}

export interface InitResult {
    ok:boolean;
    /**
     * The steps that were carried out, in order. Each one is the plan line
     * that names the step. A step with nothing to do is in neither list.
     */
    finished:string[];
    /**
     * The steps that were not carried out, in order. After a failed
     * command, the first one is the step that failed. When that is a
     * `skills add` that exited 0, its line names only the missing skills.
     */
    remaining:string[];
}

/** Where a `skills add` installs from, as the `skills` CLI takes it. */
interface Origin {
    /** The exact argument that is run */
    arg:string;
    /** The form for plan lines, which can be shorter */
    label:string;
}

function sourceOrigin (id:SourceId):Origin {
    const { repo, sha } = SOURCES[id]
    return { arg: `${repo}@${sha}`, label: `${repo}@${sha.slice(0, 7)}` }
}

/**
 * The folder of bundled skills, as given to the `skills` CLI, which writes
 * the path to `skills-lock.json`. Inside the project it is relative, so that
 * the file is the same on every machine. It must then start with `./`, or
 * the CLI reads it as a GitHub repo.
 */
function bundlePath (skillsDir:string, projectDir:string):string {
    const path = relative(projectDir, skillsDir)
    // On Windows, the path to another drive is absolute.
    const isOutside = path.split(sep)[0] === '..' || isAbsolute(path)
    return isOutside ? skillsDir : `./${path.split(sep).join('/')}`
}

/** One `skills add` call: an origin and the skills to take from it. */
interface SkillsAddStep {
    kind:'skills-add';
    origin:Origin;
    /** Skills to install. Empty when all of them are already there. */
    skills:string[];
    /** Skills left out because every agent already has them */
    installed:string[];
    /** The root skill, when an inanna-malick pack is being installed */
    root?:string;
    /** `skills` CLI agent names to install for */
    agents:string[];
}

/** One package manager call that adds dev dependencies. */
interface NpmInstallStep {
    kind:'npm-install';
    cmd:string;
    args:string[];
    /** The developer asked for skills only, so the call is not made */
    skip:boolean;
}

/** The installed binary of a pack, putting its own skills in place. */
interface SkillSetupStep {
    kind:'skill-setup';
    pack:BinaryPack;
    /** The binary's own arguments */
    args:string[];
    /** What a developer types to run a project's binary by name */
    runner:'npx'|'yarn';
    /** Skills only, and `package.json` does not list the package */
    skip:boolean;
}

/** One tracker doc, copied from a template into the project. */
interface WriteDocStep {
    kind:'write-doc';
    /** File name in the templates folder */
    template:string;
    /** Path relative to the project folder */
    path:string;
    /** The file is already there and is left alone */
    skip:boolean;
}

/** A file the developer also writes in, of which `init` owns a part. */
interface EditFileStep {
    kind:'edit-file';
    /** Path relative to the project folder */
    path:string;
    /** The new text of the file, from its current text */
    edit:(text:string) => string;
    /** The file already says what it should */
    skip:boolean;
}

/** Create the triage labels on the project's GitHub repo. */
interface CreateLabelsStep {
    kind:'create-labels';
    /** `gh` can't be used, so the commands are only printed */
    skip:boolean;
}

/** The labels that `docs-templates/triage-labels.md` describes. */
const TRIAGE_LABELS = [
    'needs-triage',
    'needs-info',
    'ready-for-agent',
    'ready-for-human',
    'wontfix',
]

/** A plan line with nothing to carry out, such as why something is out. */
interface NoteStep {
    kind:'note';
    text:string;
}

type Step =
    |SkillsAddStep
    |NpmInstallStep
    |SkillSetupStep
    |NoteStep
    |WriteDocStep
    |EditFileStep
    |CreateLabelsStep

function skillsBin ():string {
    return fileURLToPath(import.meta.resolve('skills/bin/cli.mjs'))
}

/** What planning needs to know about the project, machine and tools. */
interface ProjectFacts extends InstallFacts {
    /** The text of a project file. Empty when there is no such file. */
    read:(path:string) => string;
    /** Whether `gh` can be used. False when the tracker is not github. */
    ghReady:boolean;
    /** One file is a link to the other, so an import would be of itself */
    claudeMdIsAgentsMd:boolean;
    /**
     * Whether bombadil's own skills are in place for every chosen agent.
     * False when the pack is not chosen, or is disabled.
     */
    bombadilSkills:boolean;
    /** Whether bombadil has a browser to drive. True if not chosen. */
    hasBrowser:boolean;
    /**
     * The project folder each agent reads skills from, by `skills` CLI
     * agent name. A name the CLI does not know is not in here.
     */
    agentFolders:Map<string, string>;
    /** The folder of bundled skills, as given to the `skills` CLI */
    bundle:string;
    /** Name of the lockfile nearest to the project, if there is one */
    lockfile?:string;
    /** Whether Yarn's Plug'n'Play stands in for `node_modules` */
    plugNPlay:boolean;
}

/** The docs for a tracker convention, in the order they are written. */
function trackerDocs (
    { tracker = 'none', force }:InitAnswers,
    facts:ProjectFacts
):WriteDocStep[] {
    if (tracker === 'none') return []
    const docs = [
        [`issue-tracker.${tracker}.md`, 'issue-tracker.md'],
        ['triage-labels.md', 'triage-labels.md'],
        ['domain.md', 'domain.md'],
    ]
    return docs.map(([template, name]) => {
        const path = `docs/agents/${name}`
        return {
            kind: 'write-doc',
            template,
            path,
            skip: !force && facts.exists(path),
        }
    })
}

function editStep (
    path:string,
    edit:EditFileStep['edit'],
    facts:ProjectFacts
):EditFileStep {
    const text = facts.read(path)
    return { kind: 'edit-file', path, edit, skip: edit(text) === text }
}

interface PackageManager {
    cmd:string;
    /** Arguments that add dev dependencies, before the package names */
    addDev:string[];
}

const NPM:PackageManager = {
    cmd: 'npm',
    addDev: ['install', '--save-dev'],
}

/**
 * The package manager each lockfile stands for. The order matters within
 * one folder: npm comes last, so a stray `package-lock.json` does not win.
 */
const LOCKFILES:[string, PackageManager][] = [
    ['pnpm-lock.yaml', { cmd: 'pnpm', addDev: ['add', '--save-dev'] }],
    ['yarn.lock', { cmd: 'yarn', addDev: ['add', '--dev'] }],
    ['bun.lock', { cmd: 'bun', addDev: ['add', '--dev'] }],
    ['bun.lockb', { cmd: 'bun', addDev: ['add', '--dev'] }],
    ['package-lock.json', NPM],
    ['npm-shrinkwrap.json', NPM],
]

function packageManager (facts:ProjectFacts):PackageManager {
    const found = LOCKFILES.find(([file]) => file === facts.lockfile)
    return found ? found[1] : NPM
}

/** Whether the project's `package.json` already lists a package. */
function isListed ({ name }:NpmPackage, facts:ProjectFacts):boolean {
    return hasDependency(facts.read('package.json'), name)
}

/**
 * One package manager call that adds the packs' npm packages, and a note
 * for each package that is left out. A package the project already has is
 * left alone unless `force` is given, because adding it again could change
 * its version and move it to the dev dependencies.
 */
function npmInstalls (
    packs:Pack[],
    { noNpm = false, force = false }:InitAnswers,
    facts:ProjectFacts
):(NpmInstallStep|NoteStep)[] {
    const names = new Set<string>()
    const notes = new Set<string>()
    for (const pack of packs) {
        if (pack.provider !== 'antithesis' || !pack.npm) continue
        const blocker = npmBlocker(pack.npm, facts)
        if (blocker) {
            notes.add(`skip ${pack.npm.name}: ${blocker}`)
        } else if (!force && isListed(pack.npm, facts)) {
            notes.add(`skip ${pack.npm.name} (already in package.json)`)
        } else {
            names.add(pack.npm.name)
        }
    }

    const steps:(NpmInstallStep|NoteStep)[] = [...notes].map(text => (
        { kind: 'note', text }
    ))
    if (names.size) {
        const { cmd, addDev } = packageManager(facts)
        steps.push({
            kind: 'npm-install',
            cmd,
            args: [...addDev, ...names],
            skip: noNpm,
        })
    }
    return steps
}

/** The commands that let a pack's binary install its own skills. */
function skillSetups (
    packs:Pack[],
    { agent, noNpm = false }:InitAnswers,
    facts:ProjectFacts
):SkillSetupStep[] {
    return packs.filter(isBinaryPack).map(pack => ({
        kind: 'skill-setup',
        pack,
        args: [
            'skill',
            'setup',
            '--project',
            ...bombadilAgents(agent).flatMap(name => ['--agent', name]),
        ],
        runner: facts.plugNPlay ? 'yarn' : 'npx',
        skip: noNpm && !isListed(pack.npm, facts),
    }))
}

/**
 * Whether a skill is in place for an agent. A folder alone does not count,
 * because the `skills` CLI can leave one that only holds nested skills,
 * under the name of a skill it did not install. Undefined when the agent name
 * is not known, because there is no folder to check.
 */
function isInPlace (
    skill:string,
    agent:string,
    { agentFolders, exists }:ProjectFacts
):boolean|undefined {
    const folder = agentFolders.get(agent)
    return folder ? exists(`${folder}/${skill}/SKILL.md`) : undefined
}

/**
 * The skills of a `skills add` that some agent still lacks. An unknown
 * agent name is left to the `skills` CLI.
 */
function missingSkills (
    { skills, agents }:SkillsAddStep,
    facts:ProjectFacts
):string[] {
    return skills.filter(skill => agents.some(agent => (
        isInPlace(skill, agent, facts) === false
    )))
}

/** Campaign includes praxis, so asking for both means campaign. */
function resolvePacks (packs:PackName[]):PackName[] {
    return packs.includes('campaign') ?
        packs.filter(name => name !== 'praxis') :
        packs
}

/**
 * Pure planning: turn the answers and project facts into an ordered list
 * of steps. There is one `skills add` per source, and one for the bundled
 * skills. Skills shared by a provider's packs come after the packs. Skills
 * that every chosen agent already has are left out, unless `force` is given.
 * npm installs come after every `skills add`, then the binaries that install
 * their own skills, and file writes come after every install command: tracker docs, then
 * `AGENTS.md` and `CLAUDE.md`, unless no pack is in use. The GitHub labels
 * come last.
 */
function plan (answers:InitAnswers, facts:ProjectFacts):Step[] {
    const agents = [...new Set(['universal', ...answers.agent ?? []])]
    const steps = new Map<string, SkillsAddStep>()
    const add = (origin:Origin, skills:string[], root?:string) => {
        const step = steps.get(origin.arg)
        steps.set(origin.arg, {
            kind: 'skills-add',
            origin,
            skills: [...new Set([...(step?.skills ?? []), ...skills])],
            installed: [],
            root: step?.root ?? root,
            agents,
        })
    }

    const notes:NoteStep[] = []
    const note = (text:string) => notes.push({ kind: 'note', text })
    const chosen = [...new Set(resolvePacks(answers.pack ?? []))]
    const packs = chosen.filter(name => {
        const blocker = packBlocker(name, facts)
        if (blocker) note(`skip ${name}: ${blocker}`)
        return !blocker
    }).map(name => PACKS[name])
    for (const pack of packs) {
        if (isBinaryPack(pack)) continue
        const origin = sourceOrigin(pack.source)
        if (pack.provider !== 'inanna-malick') {
            add(origin, packSkills(pack))
            continue
        }
        const { root, bundled } = pack
        const fetched = packSkills(pack).filter(s => !bundled.includes(s))
        add(origin, fetched, root)
        if (bundled.length) {
            add({ arg: facts.bundle, label: facts.bundle }, bundled, root)
        }
    }

    // A package that is added in this run brings skills of its own version.
    const inPlace = (pack:Pack) => {
        return !answers.force && isBinaryPack(pack) &&
            isListed(pack.npm, facts) && facts.bombadilSkills
    }
    // A pack that is only a binary is skipped as a whole when its package
    // is not listed and won't be added.
    const used = packs.filter(pack => {
        return !isBinaryPack(pack) || !answers.noNpm ||
            isListed(pack.npm, facts)
    })
    for (const pack of packs.filter(isBinaryPack)) {
        if (inPlace(pack)) {
            note(`skip ${pack.bin} skills (already installed)`)
        }
        if (used.includes(pack)) {
            if (!facts.hasBrowser) {
                note(`warning: ${pack.bin} needs Chrome or Chromium, and ` +
                    `none was found. See ${pack.docs}`)
            }
            continue
        }
        note(`skip ${pack.bin} (skills only). Its skills do nothing ` +
            `without the ${pack.npm.name} package.`)
    }
    for (const provider of new Set(
        chosen.map(name => PACKS[name].provider)
    )) {
        const { shared } = PROVIDERS[provider]
        if (!shared) continue
        if (used.some(pack => pack.provider === provider)) {
            add(sourceOrigin(shared.source), shared.skills)
        } else {
            note(`skip ${shared.skills.join(', ')} (no pack that uses it)`)
        }
    }

    const section = renderSection({
        tracker: answers.tracker ?? 'none',
        packs: chosen.filter(name => used.includes(PACKS[name])),
        // It may also be there from an earlier run with other packs.
        research: used.some(pack => pack.provider === 'antithesis') ||
            isInPlace('antithesis-research', 'universal', facts) === true,
    })
    // With no pack in use, a section would say nothing about packs, and
    // could replace a useful one from an earlier run.
    const agentFile = (
        path:string,
        edit:EditFileStep['edit']
    ):EditFileStep|NoteStep => {
        return used.length ?
            editStep(path, edit, facts) :
            { kind: 'note', text: `skip ${path} (no pack in use)` }
    }
    const edits = [agentFile('AGENTS.md', text => putSection(text, section))]
    if (agents.includes('claude-code') && !facts.claudeMdIsAgentsMd) {
        edits.push(agentFile('CLAUDE.md', importAgentsMd))
    }

    const labels:CreateLabelsStep[] = answers.tracker === 'github' ?
        [{ kind: 'create-labels', skip: !facts.ghReady }] :
        []

    // An unknown agent name has no folder to check, so nothing counts as
    // installed for it, and the `skills` CLI gets to reject the name.
    const installed = (skill:string) => {
        return !answers.force &&
            agents.every(agent => isInPlace(skill, agent, facts))
    }
    const adds = [...steps.values()].map(step => ({
        ...step,
        skills: step.skills.filter(skill => !installed(skill)),
        installed: step.skills.filter(installed),
    }))

    return [
        ...adds,
        ...notes,
        ...npmInstalls(packs, answers, facts),
        ...skillSetups(
            packs.filter(pack => !inPlace(pack)),
            answers,
            facts
        ),
        ...trackerDocs(answers, facts),
        ...edits,
        ...labels,
    ]
}

/** Yarn's loader files. The second is from Yarn Classic. */
const PNP_LOADERS = ['.pnp.cjs', '.pnp.js']

/** The loader of the Plug'n'Play project a folder is in, if it is in one. */
function pnpLoader (projectDir:string):string|undefined {
    return findUp(projectDir, PNP_LOADERS)
}

/**
 * Print the path of the module named by the first argument, as resolved
 * from the current folder, or exit 1 and print why it can't be resolved. The
 * loader of Yarn Classic rejects a request with the `node:` prefix, so this
 * must not use one.
 */
const RESOLVE = 'const { createRequire } = require("module");' +
    'const { resolve } = createRequire(process.cwd() + "/package.json");' +
    'try { process.stdout.write(resolve(process.argv[1])) } ' +
    'catch (err) { ' +
    'process.stdout.write(err.message.split("\\n")[0]); ' +
    'process.exitCode = 1 }'

/** Thrown when Yarn's loader can't find a pack's binary. */
class BinaryNotFound extends Error {}

/**
 * The arguments that make node run a pack's installed binary. In a Yarn
 * Plug'n'Play project there is no `node_modules` folder, so node itself is
 * asked for the script with Yarn's loader preloaded. The binary needs the
 * loader too, to find its own dependencies. The loader's API is not used,
 * because it differs between Yarn versions.
 *
 * Throws `BinaryNotFound` when the loader can't resolve the script. That is
 * the case with Yarn 2 and later when the package's `exports` leaves the
 * script out.
 */
export function binaryArgs (pack:BinaryPack, projectDir:string):string[] {
    const loader = pnpLoader(projectDir)
    if (!loader) return [binaryScript(pack, projectDir)]
    const preload = ['--require', loader]
    const { status, stdout } = spawnSync(
        process.execPath,
        [...preload, '-e', RESOLVE, `${pack.npm.name}/${pack.script}`],
        { cwd: projectDir, encoding: 'utf8' }
    )
    if (status === 0) return [...preload, stdout]
    // A loader can be left over in a project that has `node_modules` again.
    const script = binaryScript(pack, projectDir)
    if (existsSync(script)) return [...preload, script]
    throw new BinaryNotFound(
        `Yarn's Plug'n'Play loader can't find the ${pack.bin} binary ` +
        `(${stdout || 'the loader failed'})`
    )
}

/**
 * The script of a pack's binary in the nearest `node_modules`. In a
 * workspace the package can be hoisted to a parent folder's
 * `node_modules`, so parents are checked too, as node does.
 */
function binaryScript (
    { npm, script }:BinaryPack,
    projectDir:string
):string {
    const path = join('node_modules', npm.name, script)
    let dir = projectDir
    while (!existsSync(join(dir, path))) {
        // Not installed anywhere. Running this path gives a clear error.
        if (dirname(dir) === dir) return join(projectDir, path)
        dir = dirname(dir)
    }
    return join(dir, path)
}

/**
 * The path of the nearest file with one of the given names, looking in the
 * project folder and then in each parent. Within one folder, the first name
 * in the list wins. The folder with a `.git` entry is the last one checked,
 * so nothing outside the repository is found. The entry is a file in a git
 * worktree.
 */
function findUp (projectDir:string, names:string[]):string|undefined {
    let dir = projectDir
    while (true) {
        const found = names.find(name => existsSync(join(dir, name)))
        if (found) return join(dir, found)
        const isRepoRoot = existsSync(join(dir, '.git'))
        if (isRepoRoot || dirname(dir) === dir) return undefined
        dir = dirname(dir)
    }
}

/** Whether two paths lead to the same file, following links. */
function isSameFile (a:string, b:string):boolean {
    return existsSync(a) && existsSync(b) &&
        realpathSync(a) === realpathSync(b)
}

function toCommand (
    step:SkillsAddStep|NpmInstallStep|SkillSetupStep,
    projectDir:string
):Command {
    if (step.kind === 'skill-setup') {
        return {
            cmd: process.execPath,
            args: [...binaryArgs(step.pack, projectDir), ...step.args],
            cwd: projectDir,
        }
    }
    if (step.kind === 'npm-install') {
        return { cmd: step.cmd, args: step.args, cwd: projectDir }
    }
    return {
        cmd: process.execPath,
        args: [
            skillsBin(),
            'add',
            step.origin.arg,
            ...step.skills.flatMap(s => ['--skill', s]),
            ...step.agents.flatMap(a => ['-a', a]),
            '-y',
            '--no-telemetry',
            '--no-gitignore',
        ],
        cwd: projectDir,
    }
}

function writeDoc (
    step:WriteDocStep,
    projectDir:string,
    templatesDir:string
):void {
    const target = join(projectDir, step.path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, readFileSync(join(templatesDir, step.template)))
}

/** The text of a file, or an empty string when there is none. */
function readText (path:string):string {
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function editFile ({ path, edit }:EditFileStep, projectDir:string):void {
    const target = join(projectDir, path)
    writeFileSync(target, edit(readText(target)))
}

/** A command exactly as it is run. */
function commandLine (
    { cmd, args }:Pick<Command, 'cmd'|'args'>
):string {
    return [cmd, ...args].join(' ')
}

/**
 * A setup command as the developer would type it. The binary is only on
 * PATH through npx, or through yarn in a Plug'n'Play project. The package is
 * in `package.json` by then, so npx uses the project's own copy.
 */
function setupLine ({ runner, pack, args }:SkillSetupStep):string {
    return [runner, pack.bin, ...args].join(' ')
}

function labelCommands (projectDir:string):Command[] {
    return TRIAGE_LABELS.map(label => ({
        cmd: 'gh',
        args: ['label', 'create', label],
        cwd: projectDir,
    }))
}

function printCommands (
    commands:Command[],
    print:(line:string) => void
):void {
    for (const command of commands) print(`  ${commandLine(command)}`)
}

/**
 * Create the triage labels, after a confirmation of their own because
 * this changes the remote repo.
 *
 * `gh label create` fails when the label exists, and its exit code does
 * not say why it failed. `--force` would avoid that by overwriting the
 * label's colour and description, so a failure is reported and passed
 * over instead of failing the run.
 */
async function createLabels (
    step:CreateLabelsStep,
    projectDir:string,
    yes:boolean,
    env:InitEnv,
    print:(line:string) => void
):Promise<void> {
    const commands = labelCommands(projectDir)
    if (step.skip) {
        print('gh is missing or not logged in. To create the labels, run:')
        printCommands(commands, print)
        return
    }

    if (!yes && await env.prompt(LABELS_QUESTION) !== 'create') return

    const failed:Command[] = []
    for (const command of commands) {
        const { code } = await env.run(command)
        if (code !== 0) failed.push(command)
    }
    if (failed.length) {
        print('These commands failed. A label that already exists was ' +
            'left as it is. For any other error, run them again:')
        printCommands(failed, print)
    }
}

/**
 * The plan lines for one step. A `skills add` is written as the
 * equivalent `npx skills` command the developer would recognise. The
 * command `init` really runs uses the full SHA and this package's own
 * copy of the CLI.
 */
function describe (step:Step):string[] {
    if (step.kind === 'note') return [step.text]
    if (step.kind === 'write-doc') {
        return [step.skip ?
            `skip ${step.path} (already exists)` :
            `write ${step.path}`]
    }
    if (step.kind === 'edit-file') {
        return [step.skip ?
            `skip ${step.path} (already up to date)` :
            `write ${step.path}`]
    }
    if (step.kind === 'create-labels') {
        const labels = TRIAGE_LABELS.join(', ')
        return [step.skip ?
            `skip GitHub labels: ${labels} (gh is not ready)` :
            `create GitHub labels: ${labels}`]
    }
    if (step.kind === 'npm-install') {
        const line = commandLine(step)
        return [step.skip ? `skip ${line} (skills only)` : line]
    }
    if (step.kind === 'skill-setup') {
        const line = setupLine(step)
        return [step.skip ? `skip ${line} (skills only)` : line]
    }

    const skipped = step.installed.map(skill => {
        return `skip ${skill} (already installed)`
    })
    if (!step.skills.length) return skipped

    const lines = [
        `npx skills add ${step.origin.label} ` +
            [
                ...step.skills.map(s => `--skill ${s}`),
                ...step.agents.map(a => `-a ${a}`),
            ].join(' '),
    ]
    if (step.root && step.skills.includes(step.root)) {
        const rest = step.skills.filter(s => s !== step.root)
        lines.push(`  ${step.root}`)
        if (rest.length) lines.push(`    also installs: ${rest.join(', ')}`)
    }
    return [...lines, ...skipped]
}

/** Whether carrying out a step changes anything. */
function hasWork (step:Step):boolean {
    if (step.kind === 'note') return false
    return step.kind === 'skills-add' ? step.skills.length > 0 : !step.skip
}

/**
 * The plan lines that name the steps with something to do. The first line
 * of a description is the step itself.
 */
function workLines (steps:Step[]):string[] {
    return steps.filter(hasWork).map(step => describe(step)[0])
}

/** Say why a run stopped at a command, and where. */
function printFailure (
    { finished, remaining }:InitResult,
    reason:string,
    print:(line:string) => void
):void {
    const list = (lines:string[]) => {
        for (const line of lines.length ? lines : ['nothing']) {
            print(`  ${line}`)
        }
    }
    print(`${reason}, so init stopped.`)
    print('Finished:')
    list(finished)
    print('Remaining, starting with the command that failed:')
    list(remaining)
    print('Run init again to do the rest.')
}

const USAGE = [
    'Name at least one pack with --pack.',
    `Example: npx proptest init --pack ${PACK_NAMES[0]} --yes`,
    `Packs: ${PACK_NAMES.join(', ')}`,
].join('\n')

function consentQuestion ({ noNpm }:InitAnswers):SelectQuestion {
    const everything = { name: 'Install everything', value: 'everything' }
    return {
        kind: 'select',
        message: 'Go ahead?',
        choices: [
            ...(noNpm ? [] : [everything]),
            { name: 'Skills only', value: 'skills-only' },
            { name: 'Cancel', value: 'cancel' },
        ],
    }
}

const LABELS_QUESTION:SelectQuestion = {
    kind: 'select',
    message: 'Create the triage labels on this GitHub repo?',
    choices: [
        { name: 'Create the labels', value: 'create' },
        { name: 'Skip', value: 'skip' },
    ],
}

/** The facts that decide what can be installed in a project. */
export function installFacts (
    projectDir:string,
    env:InitEnv
):InstallFacts {
    return {
        platform: `${env.platform}-${env.arch}`,
        exists: path => existsSync(join(projectDir, path)),
    }
}

/**
 * Whether bombadil is already set up in a project for the given `skills`
 * CLI agent names. Never true where the pack is disabled.
 */
export async function bombadilInstalled (
    projectDir:string,
    env:InitEnv,
    agents?:string[]
):Promise<boolean> {
    if (packBlocker('bombadil', installFacts(projectDir, env))) return false
    return isBombadilInstalled({
        packageJson: readFileSync(join(projectDir, 'package.json'), 'utf8'),
        status: await env.bombadilStatus(projectDir),
        agents: bombadilAgents(agents),
    })
}

/** Ask the `skills` package where its agents keep project skills. */
async function agentFolders ():Promise<Map<string, string>> {
    // Loaded here because most runs of the CLI, like --help, don't need it.
    const { getSupportedAgents } = await import('skills')
    return new Map(getSupportedAgents().map(agent => (
        [agent.id, agent.projectSkillsDir]
    )))
}

export async function init (
    answers:InitAnswers,
    projectDir:string,
    env:InitEnv
):Promise<InitResult> {
    const print = env.print ?? console.log

    if (!answers.pack?.length) {
        print(USAGE)
        return { ok: false, finished: [], remaining: [] }
    }

    const project = installFacts(projectDir, env)
    const lockfile = findUp(projectDir, LOCKFILES.map(([file]) => file))
    const facts:ProjectFacts = {
        ...project,
        bombadilSkills: answers.pack.includes('bombadil') &&
            !packBlocker('bombadil', project) &&
            hasBombadilSkills({
                status: await env.bombadilStatus(projectDir),
                agents: bombadilAgents(answers.agent),
            }),
        hasBrowser: !answers.pack.includes('bombadil') ||
            env.hasBrowser(),
        read: path => readText(join(projectDir, path)),
        claudeMdIsAgentsMd: isSameFile(
            join(projectDir, 'CLAUDE.md'),
            join(projectDir, 'AGENTS.md')
        ),
        ghReady: answers.tracker === 'github' && await env.ghReady(),
        agentFolders: await agentFolders(),
        bundle: bundlePath(env.skillsDir, projectDir),
        lockfile: lockfile && basename(lockfile),
        plugNPlay: Boolean(pnpLoader(projectDir)),
    }
    let steps = plan(answers, facts)

    print('proptest init will:')
    const planLines = steps.flatMap(describe)
    planLines.forEach(line => print(line))

    if (!answers.yes && !env.isTTY) {
        print('stdin is not a terminal, so nothing was installed.')
        print('Pass --yes to install the plan above.')
        return { ok: false, finished: [], remaining: workLines(steps) }
    }

    const consent = answers.yes ?
        (answers.noNpm ? 'skills-only' : 'everything') :
        await env.prompt(consentQuestion(answers))
    if (consent !== 'everything' && consent !== 'skills-only') {
        print('Cancelled. Nothing was installed or written.')
        return { ok: true, finished: [], remaining: workLines(steps) }
    }

    if (consent === 'skills-only' && !answers.noNpm) {
        // The plan above was for everything. Say what this answer changes.
        steps = plan({ ...answers, noNpm: true }, facts)
        steps.flatMap(describe)
            .filter(line => !planLines.includes(line))
            .forEach(line => print(line))
    }

    /** End the run at step `i`. `rest` is what is left to do of it. */
    const stopAt = (i:number, rest:Step, reason:string):InitResult => {
        const result = {
            ok: false,
            finished: workLines(steps.slice(0, i)),
            remaining: workLines([rest, ...steps.slice(i + 1)]),
        }
        printFailure(result, reason, print)
        return result
    }

    const notRun:string[] = []
    for (const [i, step] of steps.entries()) {
        if (step.kind === 'note') continue
        if (step.kind === 'npm-install' && step.skip) {
            notRun.push(commandLine(step))
            continue
        }
        if (step.kind === 'skill-setup' && step.skip) {
            notRun.push(setupLine(step))
            continue
        }
        if (step.kind === 'write-doc') {
            if (!step.skip) writeDoc(step, projectDir, env.templatesDir)
            continue
        }
        if (step.kind === 'edit-file') {
            if (!step.skip) editFile(step, projectDir)
            continue
        }
        if (step.kind === 'create-labels') {
            await createLabels(
                step,
                projectDir,
                Boolean(answers.yes),
                env,
                print
            )
            continue
        }
        if (step.kind === 'skills-add' && !step.skills.length) continue
        let command:Command
        try {
            command = toCommand(step, projectDir)
        } catch (err) {
            if (!(err instanceof BinaryNotFound)) throw err
            const result = stopAt(i, step, err.message)
            print('With Yarn 2 or later, set `nodeLinker: node-modules` in ' +
                '.yarnrc.yml and run `yarn install` before that.')
            return result
        }
        const { code } = await env.run(command)
        if (code !== 0) {
            return stopAt(i, step, `A command failed with exit code ${code}`)
        }
        if (step.kind !== 'skills-add') continue
        // The `skills` CLI can exit 0 without installing every skill.
        const missing = missingSkills(step, facts)
        if (missing.length) {
            // Only the missing skills remain to be installed.
            return stopAt(
                i,
                { ...step, skills: missing },
                'A command exited with code 0 without installing ' +
                    missing.join(', ')
            )
        }
    }

    if (notRun.length) {
        print('No npm packages were installed. To add them later, run:')
        for (const line of notRun) print(line)
    }
    return { ok: true, finished: workLines(steps), remaining: [] }
}
