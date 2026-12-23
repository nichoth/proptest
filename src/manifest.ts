/**
 * Pack manifest. Each pack's skills and the sources they come from are
 * kept here as data. Nothing is discovered at install time.
 */

export interface Source {
    /** GitHub `owner/repo` */
    repo:string;
    /** Full commit SHA. Upstream publishes no tags. */
    sha:string;
}

export type SourceId = 'inanna-malick'|'hegel-skill'|'antithesis-skills'

export const SOURCES:Record<SourceId, Source> = {
    'inanna-malick': {
        repo: 'inanna-malick/agent-skills',
        sha: 'e148f75e91f240f6715d96e8994288c736eb4e8f',
    },
    'hegel-skill': {
        repo: 'hegeldev/hegel-skill',
        sha: '88dc42e0751539d8c68208a8210f70f34f3e275d',
    },
    'antithesis-skills': {
        repo: 'antithesishq/antithesis-skills',
        sha: 'e69e5722f9e860d7bdd7314c7e5de130e462b76d',
    },
}

/** Skills to install from one source. */
export interface SkillSet {
    source:SourceId;
    skills:string[];
}

export type ProviderName = 'inanna-malick'|'antithesis'

export interface Provider {
    /** Installed whenever at least one of the provider's packs is */
    shared?:SkillSet;
}

export const PROVIDERS:Record<ProviderName, Provider> = {
    'inanna-malick': {},
    antithesis: {
        shared: {
            source: 'antithesis-skills',
            skills: ['antithesis-research'],
        },
    },
}

export type PackName = 'campaign'|'praxis'|'hegel'|'bombadil'

/** A pack named after a root skill that uses the pack's other skills. */
export interface RootedPack {
    provider:'inanna-malick';
    source:SourceId;
    /** The skill the pack is named after */
    root:string;
    /** Skills the root skill links to */
    dependencies:string[];
    /**
     * Skills the root skill mentions but does not need. Only the
     * maintainer script `scripts/check-pins.ts` reads this.
     */
    ignoredLinks:string[];
    /** Skills nothing links to, installed with the pack anyway */
    extra:string[];
    /**
     * Which of the pack's skills ship in this package, in `src/skills`,
     * and are installed from there instead of from the source.
     */
    bundled:string[];
}

/** An npm package a pack needs, installed as a dev dependency. */
export interface NpmPackage {
    name:string;
    /** `platform-arch` pairs the package has a native build for */
    platforms:string[];
    /** Advice for a project with no `package.json` */
    withoutPackageJson:string;
}

export interface AntithesisPack extends SkillSet {
    provider:'antithesis';
    npm?:NpmPackage;
}

/**
 * A pack whose npm package holds a binary that installs the skills itself.
 * The binary owns the list of skills, so none are named here. The skills
 * are stubs that run the binary, so the pack is useless without it.
 */
export interface BinaryPack {
    provider:'antithesis';
    npm:NpmPackage;
    /** What the binary is called on the command line */
    bin:string;
    /** Path of the binary's script inside the npm package */
    script:string;
    /** Where to read how to install it and the browser it drives */
    docs:string;
}

export type Pack = RootedPack|AntithesisPack|BinaryPack

export function isBinaryPack (pack:Pack):pack is BinaryPack {
    return 'bin' in pack
}

export const BOMBADIL:BinaryPack = {
    provider: 'antithesis',
    bin: 'bombadil',
    script: 'bin/bombadil.js',
    docs: 'https://github.com/antithesishq/bombadil',
    npm: {
        name: '@antithesishq/bombadil',
        platforms: ['linux-x64', 'linux-arm64', 'darwin-arm64'],
        withoutPackageJson: 'Create one with `npm init` first.',
    },
}

export const PACKS:Record<PackName, Pack> = {
    // Every skill in the source, with this package's fork of the root skill
    // in place of the source's own. Curated by hand, like all the sets here;
    // they are not the transitive closure of upstream links.
    campaign: {
        provider: 'inanna-malick',
        source: 'inanna-malick',
        root: 'proptest-campaign',
        dependencies: [
            'proptest-praxis',
            'mutation-challenger',
            'root-and-branch',
            'write-agent-prompts',
            'write-reports',
        ],
        ignoredLinks: [],
        extra: ['write-plans'],
        bundled: ['proptest-campaign'],
    },
    praxis: {
        provider: 'inanna-malick',
        source: 'inanna-malick',
        root: 'proptest-praxis',
        dependencies: ['mutation-challenger', 'root-and-branch'],
        // Mentioned in passing by references/domain-lenses.md
        ignoredLinks: ['proptest-campaign'],
        extra: ['write-plans'],
        bundled: [],
    },
    hegel: {
        provider: 'antithesis',
        source: 'hegel-skill',
        skills: ['hegel', 'hegel-review'],
        npm: {
            name: '@hegeldev/hegel',
            platforms: [
                'linux-x64',
                'linux-arm64',
                'darwin-arm64',
                'win32-x64',
                'win32-arm64',
            ],
            withoutPackageJson: 'Install the hegel library for your ' +
                'language yourself.',
        },
    },
    bombadil: BOMBADIL,
}

export const PACK_NAMES = Object.keys(PACKS) as PackName[]

/** Where a skill is installed, relative to the project folder. */
export function skillPath (skill:string):string {
    return `.agents/skills/${skill}`
}

/** The skills a pack installs, bundled ones too, root skill first. */
export function packSkills (pack:RootedPack|AntithesisPack):string[] {
    return pack.provider === 'inanna-malick' ?
        [pack.root, ...pack.dependencies, ...pack.extra] :
        pack.skills
}

/** What decides whether something can be installed in a project. */
export interface InstallFacts {
    /** `platform-arch`, such as `linux-x64` */
    platform:string;
    /** Whether a file or folder exists, by path relative to the project */
    exists:(path:string) => boolean;
}

/** Why an npm package can't be installed here, if it can't. */
export function npmBlocker (
    { platforms, withoutPackageJson }:NpmPackage,
    facts:InstallFacts
):string|undefined {
    if (!facts.exists('package.json')) {
        return `no package.json. ${withoutPackageJson}`
    }
    if (!platforms.includes(facts.platform)) {
        return `no build for ${facts.platform}`
    }
}

/**
 * Why a pack is disabled here, if it is. Only a pack that is nothing
 * without its npm package can be. Other packs still install their skills.
 */
export function packBlocker (
    name:PackName,
    facts:InstallFacts
):string|undefined {
    const pack = PACKS[name]
    return isBinaryPack(pack) ? npmBlocker(pack.npm, facts) : undefined
}

/** The bombadil binary's own names for the agents it installs for. */
export type BombadilAgent = 'codex'|'claude'

/**
 * Bombadil's names for a list of `skills` CLI agent names. `codex` is the
 * shared `.agents/skills`, so it is always there. `claude` gets real
 * copies in `.claude/skills`, which bombadil manages itself.
 */
export function bombadilAgents (agents:string[] = []):BombadilAgent[] {
    return agents.includes('claude-code') ? ['codex', 'claude'] : ['codex']
}

export interface BombadilFacts {
    /** Text of the project's `package.json` */
    packageJson:string;
    /** What `bombadil skill status --project --json` printed, if it ran */
    status?:string;
    agents:BombadilAgent[];
}

function parseJson (text:string):any {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}

/** Whether the text of a `package.json` lists a package to install. */
export function hasDependency (packageJson:string, name:string):boolean {
    const project = parseJson(packageJson)
    return Boolean(
        project?.dependencies?.[name] ||
        project?.devDependencies?.[name] ||
        project?.optionalDependencies?.[name]
    )
}

/**
 * Whether bombadil's skills are in place for every given agent. The status
 * report lists each skill once per folder, with the agents that read the
 * folder. Its states are `current`, `outdated`, `missing`, and `foreign`
 * for a skill of the same name that bombadil did not install.
 */
export function hasBombadilSkills (
    { status = '', agents }:Omit<BombadilFacts, 'packageJson'>
):boolean {
    const skills = parseJson(status)?.skills
    if (!Array.isArray(skills)) return false
    return agents.every(agent => {
        const own = skills.filter(skill => skill.agents?.includes(agent))
        return own.length > 0 && own.every(({ state }) => (
            state === 'current' || state === 'outdated'
        ))
    })
}

/**
 * Whether bombadil is a dependency of the project and its skills are in
 * place for every given agent.
 */
export function isBombadilInstalled (
    { packageJson, ...facts }:BombadilFacts
):boolean {
    return hasDependency(packageJson, BOMBADIL.npm.name) &&
        hasBombadilSkills(facts)
}

/** Packs whose skills are named in this manifest. */
export type SkillPackName = Exclude<PackName, 'bombadil'>

/**
 * Whether all of a pack's own skills are installed. Skills shared by the
 * provider's packs don't count. `exists` takes a path relative to the
 * project folder.
 */
export function isPackInstalled (
    name:SkillPackName,
    exists:(path:string) => boolean
):boolean {
    const pack = PACKS[name]
    return !isBinaryPack(pack) &&
        packSkills(pack).every(skill => exists(skillPath(skill)))
}
