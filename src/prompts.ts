import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
    PACKS,
    PACK_NAMES,
    isPackInstalled,
    packBlocker,
    type PackName,
    type ProviderName,
} from './manifest.js'
import {
    bombadilInstalled,
    installFacts,
    type CheckboxQuestion,
    type Choice,
    type InitAnswers,
    type InitEnv,
    type SelectQuestion,
    type Tracker,
} from './init.js'

const PROVIDERS_QUESTION:CheckboxQuestion<ProviderName> = {
    kind: 'checkbox',
    message: 'Which providers do you want to install from?',
    choices: [
        // No GitHub path, because its packs come from several sources.
        { name: 'Antithesis (hegel, bombadil)', value: 'antithesis' },
        {
            name: 'inanna-malick/agent-skills ' +
                '(proptest-praxis, proptest-campaign)',
            value: 'inanna-malick',
        },
    ],
    required: true,
}

const PACK_LABELS:Record<PackName, string> = {
    campaign: 'proptest-campaign (includes proptest-praxis)',
    praxis: 'proptest-praxis',
    hegel: 'hegel',
    bombadil: 'bombadil',
}

/**
 * A provider's packs. One that can't be installed here is disabled, and
 * one that is already installed is marked.
 */
function packChoices (
    provider:ProviderName,
    projectDir:string,
    env:InitEnv,
    agents?:string[]
):Promise<Choice<PackName>[]> {
    const facts = installFacts(projectDir, env)
    const names = PACK_NAMES.filter(name => {
        return PACKS[name].provider === provider
    })
    return Promise.all(names.map(async name => ({
        name: PACK_LABELS[name],
        value: name,
        disabled: packBlocker(name, facts),
        installed: name === 'bombadil' ?
            await bombadilInstalled(projectDir, env, agents) :
            isPackInstalled(name, facts.exists),
    })))
}

/** Which packs to install: the providers first, then each one's packs. */
async function askPacks (
    projectDir:string,
    env:InitEnv,
    agents?:string[]
):Promise<PackName[]> {
    const offer = (provider:ProviderName) => {
        return packChoices(provider, projectDir, env, agents)
    }
    const providers = await env.prompt(PROVIDERS_QUESTION)
    const packs:PackName[] = []
    if (providers.includes('antithesis')) {
        packs.push(...await env.prompt<CheckboxQuestion<PackName>>({
            kind: 'checkbox',
            message: 'Which Antithesis packs do you want?',
            choices: await offer('antithesis'),
            required: true,
        }))
    }
    if (providers.includes('inanna-malick')) {
        packs.push(await env.prompt<SelectQuestion<PackName>>({
            kind: 'select',
            message: 'Which inanna-malick pack do you want?',
            choices: await offer('inanna-malick'),
        }))
    }
    return packs
}

/** Claude Code is the only agent asked about. Others need `--agent`. */
async function askAgents (
    projectDir:string,
    env:InitEnv
):Promise<string[]> {
    const claude = await env.prompt({
        kind: 'confirm',
        message: 'Link the skills for Claude Code?',
        default: existsSync(join(projectDir, '.claude')),
    })
    return claude ? ['claude-code'] : []
}

function askTracker (packs:PackName[], env:InitEnv):Promise<Tracker> {
    return env.prompt<SelectQuestion<Tracker>>({
        kind: 'select',
        message: 'Which issue tracker convention do you want to use?',
        choices: [
            { name: 'Local markdown (.scratch/)', value: 'local' },
            { name: 'GitHub Issues', value: 'github' },
            { name: 'None', value: 'none' },
        ],
        // Hegel's output needs no tracker, unlike every other pack's.
        default: packs.every(name => name === 'hegel') ? 'none' : 'local',
    })
}

/**
 * Ask for every answer that was not given as a flag, and return the
 * answers in the shape `init` takes. Without a terminal nothing is asked,
 * and `init` decides what to do about missing answers.
 */
export async function selectAnswers (
    flags:InitAnswers,
    projectDir:string,
    env:InitEnv
):Promise<InitAnswers> {
    if (!env.isTTY) return flags
    const pack = flags.pack?.length ?
        flags.pack :
        await askPacks(projectDir, env, flags.agent)
    const agent = flags.agent ?? await askAgents(projectDir, env)
    const tracker = flags.tracker ?? await askTracker(pack, env)
    return { ...flags, pack, agent, tracker }
}
