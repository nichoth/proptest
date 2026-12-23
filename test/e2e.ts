import { test } from '@substrate-system/tapzero'
import { spawn } from 'node:child_process'
import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Compiled to dist/test/index.js, so the package root is two levels up.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const cliPath = join(root, pkg.bin.proptest)

// Long enough for three clones on a slow connection.
const TIMEOUT_MS = 5 * 60 * 1000

const SKILLS = [
    'proptest-praxis',
    'mutation-challenger',
    'root-and-branch',
    'write-plans',
    'hegel',
    'hegel-review',
    'antithesis-research',
]

interface CliResult {
    code:number|null;
    timedOut:boolean;
    output:string;
}

/**
 * Run the built CLI with a stdin that stays open and never sends anything.
 * `spawnSync` would close stdin, so a prompt would see end of input and
 * exit. Here it hangs until the timeout.
 */
function runCli (
    args:string[],
    cwd:string,
    cli = cliPath
):Promise<CliResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [cli, ...args], {
            cwd,
            stdio: 'pipe',
            // Its own process group, so a timeout also stops the skills CLI.
            detached: true,
        })
        let output = ''
        let timedOut = false
        child.stdout.on('data', chunk => { output += chunk })
        child.stderr.on('data', chunk => { output += chunk })
        const timer = setTimeout(() => {
            timedOut = true
            if (child.pid) process.kill(-child.pid, 'SIGKILL')
        }, TIMEOUT_MS)
        child.on('error', err => {
            clearTimeout(timer)
            reject(err)
        })
        child.on('close', code => {
            clearTimeout(timer)
            resolve({ code, timedOut, output })
        })
    })
}

/**
 * Put the built package in a project's `node_modules`, as npm would, and
 * return the path of its CLI. The package itself is a copy, because node
 * follows a link to the real folder, which is outside of the project.
 */
function installPackage (dir:string):string {
    const modules = join(dir, 'node_modules')
    const folder = join(modules, pkg.name)
    mkdirSync(folder, { recursive: true })
    cpSync(join(root, 'package.json'), join(folder, 'package.json'))
    cpSync(join(root, 'dist'), join(folder, 'dist'), { recursive: true })
    for (const dep of ['skills', 'yargs', '@inquirer']) {
        symlinkSync(join(root, 'node_modules', dep), join(modules, dep))
    }
    return join(folder, pkg.bin.proptest)
}

function isLink (path:string):boolean {
    return Boolean(
        lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()
    )
}

function isFolder (path:string):boolean {
    return Boolean(
        lstatSync(path, { throwIfNoEntry: false })?.isDirectory()
    )
}

// Uses the real skills CLI and the network, so it is opt-in. The nested
// run of the test script skips it, so it installs only once.
if (process.env.PROPTEST_E2E && !process.env.PROPTEST_NESTED_TEST_RUN) {
    test('e2e: init installs and links packs from both providers', async t => {
        const dir = mkdtempSync(join(tmpdir(), 'proptest-e2e-'))
        try {
            const res = await runCli([
                'init', '--pack', 'praxis', '--pack', 'hegel',
                '--agent', 'claude-code', '--yes',
            ], dir)
            t.ok(!res.timedOut, 'should finish without waiting for input')
            t.equal(res.code, 0, 'should exit 0')
            if (res.code !== 0) console.error(res.output)

            for (const skill of SKILLS) {
                const shared = join(dir, '.agents', 'skills', skill)
                const link = join(dir, '.claude', 'skills', skill)
                t.ok(isFolder(shared) && existsSync(join(shared, 'SKILL.md')),
                    `should install ${skill}`)
                t.ok(isLink(link), `should make a link for ${skill}`)
                t.ok(existsSync(link) && existsSync(shared) &&
                    realpathSync(link) === realpathSync(shared),
                `should point ${skill} at its shared folder`)
            }

            t.ok(existsSync(join(dir, 'skills-lock.json')),
                'should write skills-lock.json')
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
        t.ok(!existsSync(dir), 'should remove the temp folder')
    })

    test('e2e: init installs the bundled campaign skill', async t => {
        const dir = mkdtempSync(join(tmpdir(), 'proptest-e2e-'))
        try {
            const cli = installPackage(dir)
            // The rest of the pack is there, so nothing is fetched.
            for (const skill of [
                'proptest-praxis',
                'mutation-challenger',
                'root-and-branch',
                'write-agent-prompts',
                'write-reports',
                'write-plans',
            ]) {
                const folder = join(dir, '.agents', 'skills', skill)
                mkdirSync(folder, { recursive: true })
                writeFileSync(join(folder, 'SKILL.md'), '')
            }
            const res = await runCli(['init', '--pack', 'campaign', '--yes'],
                realpathSync(dir), cli)
            t.equal(res.code, 0, 'should exit 0')
            if (res.code !== 0) console.error(res.output)

            const name = 'proptest-campaign'
            const file = join(name, 'SKILL.md')
            const installed = join(dir, '.agents', 'skills', file)
            t.ok(existsSync(installed) && readFileSync(installed)
                .equals(readFileSync(join(root, 'src', 'skills', file))),
            'should install the text that ships in the package')

            const lock = JSON.parse(
                readFileSync(join(dir, 'skills-lock.json'), 'utf8'))
            t.equal(lock.skills[name]?.sourceType, 'local',
                'should lock it to a local source')
            t.equal(lock.skills[name]?.source,
                `./node_modules/${pkg.name}/dist/skills`,
                'should lock a path that is the same on every machine')
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })
}
