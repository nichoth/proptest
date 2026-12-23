import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { checkbox, confirm, select } from '@inquirer/prompts'
import {
    binaryArgs,
    type Answer,
    type Choice,
    type InitEnv,
    type Runner,
    type PromptFn,
    type Question,
} from './init.js'
import { BOMBADIL } from './manifest.js'

/** Run a command with inherited stdio and resolve with its exit code. */
const run:Runner = (command) => new Promise(resolve => {
    const { cmd, args, cwd } = command
    // On Windows the package managers are `.cmd` files, which need a shell.
    // Their arguments are fixed strings from this package. Node itself is
    // run directly.
    const shell = process.platform === 'win32' && cmd !== process.execPath
    const child = shell ?
        spawn([cmd, ...args].join(' '), { cwd, stdio: 'inherit', shell }) :
        spawn(cmd, args, { cwd, stdio: 'inherit' })
    child.on('error', err => {
        console.error(err.message)
        resolve({ code: 1 })
    })
    child.on('close', code => resolve({ code: code ?? 1 }))
})

/** `gh auth status` fails when logged out, and can't start if missing. */
const ghReady = ():Promise<boolean> => new Promise(resolve => {
    const child = spawn('gh', ['auth', 'status'], { stdio: 'ignore' })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
})

/**
 * Without `--project`, bombadil would report on the home folder. The
 * command exits 0 even when skills are missing. A binary that can't be
 * found has no status. The setup step then reports why.
 */
const bombadilStatus = async (
    projectDir:string
):Promise<string|undefined> => {
    const args = ['skill', 'status', '--project', '--json']
    try {
        const { stdout } = await promisify(execFile)(
            process.execPath,
            [...binaryArgs(BOMBADIL, projectDir), ...args],
            { cwd: projectDir }
        )
        return stdout
    } catch {
        return undefined
    }
}

const BROWSER_COMMANDS = [
    'google-chrome-stable',
    'google-chrome',
    'chrome',
    'chromium',
    'chromium-browser',
]

const MAC_BROWSERS = [
    'Google Chrome',
    'Chromium',
    'Google Chrome Canary',
    'Google Chrome Beta',
]

/**
 * Looks roughly where bombadil does: the `CHROME` variable, then PATH, then
 * the macOS application folders. A wrong answer only affects a warning.
 */
function hasBrowser ():boolean {
    const { CHROME, PATH = '' } = process.env
    const onPath = PATH.split(delimiter).filter(Boolean).flatMap(dir => (
        BROWSER_COMMANDS.map(name => join(dir, name))
    ))
    const apps = process.platform === 'darwin' ?
        ['/Applications', join(homedir(), 'Applications')] :
        []
    const inApps = apps.flatMap(dir => MAC_BROWSERS.map(name => (
        join(dir, `${name}.app`, 'Contents', 'MacOS', name)
    )))
    return Boolean(CHROME) || [...onPath, ...inApps].some(existsSync)
}

const toInquirer = ({ name, value, disabled, installed }:Choice) => ({
    name: installed ? `${name} (installed)` : name,
    value,
    disabled,
})

/** Maps each kind of question to its inquirer prompt. Not under test. */
const ask = (question:Question):Promise<Answer> => {
    if (question.kind === 'confirm') {
        return confirm({
            message: question.message,
            default: question.default,
        })
    }
    const choices = question.choices.map(toInquirer)
    return question.kind === 'checkbox' ?
        checkbox({
            message: question.message,
            choices,
            required: question.required,
        }) :
        select({
            message: question.message,
            choices,
            default: question.default,
        })
}

// Each branch of `ask` gives the kind of answer its question calls for,
// which TypeScript can't check for a generic function.
const prompt = ask as PromptFn

/** The real environment for `init`, read from this process. */
export function realEnv ():InitEnv {
    return {
        platform: process.platform,
        arch: process.arch,
        isTTY: Boolean(process.stdin.isTTY),
        run,
        prompt,
        ghReady,
        bombadilStatus,
        hasBrowser,
        // Relative to the bundled dist/cli.js, not to this source file.
        templatesDir: fileURLToPath(
            new URL('./docs-templates', import.meta.url)
        ),
        skillsDir: fileURLToPath(new URL('./skills', import.meta.url)),
    }
}
