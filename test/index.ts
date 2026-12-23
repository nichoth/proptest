import { test, type Test } from '@substrate-system/tapzero'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { basename, delimiter, dirname, join } from 'node:path'
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import './init.js'
import './prompts.js'
import './e2e.js'
import './check-pins.js'
import { PACKS } from '../src/manifest.js'

// Compiled to dist/test/index.js, so the package root is two levels up.
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const cliPath = join(root, pkg.bin.proptest)

function run (args:string[], cwd = root, env = process.env) {
    // stdin is a pipe here, so the CLI sees a non-TTY stdin.
    return spawnSync(process.execPath, [cliPath, ...args], {
        cwd,
        env,
        encoding: 'utf8'
    })
}

function tempProject () {
    return mkdtempSync(join(tmpdir(), 'proptest-cli-'))
}

test('--help exits 0', t => {
    const res = run(['--help'])
    t.equal(res.status, 0, 'should exit 0')
})

test('init --help exits 0', t => {
    const res = run(['init', '--help'])
    t.equal(res.status, 0, 'should exit 0')
})

test('an unknown subcommand exits non-zero', t => {
    const res = run(['not-a-command'])
    t.ok(res.status !== 0, 'should exit non-zero')
})

test('no subcommand exits non-zero', t => {
    const res = run([])
    t.ok(res.status !== 0, 'should exit non-zero')
})

test('init with no pack and no TTY exits non-zero', t => {
    const res = run(['init'], tempProject())
    t.ok(res.status !== 0, 'should exit non-zero')
})

test('init --pack praxis without --yes and no TTY exits non-zero', t => {
    const res = run(['init', '--pack', 'praxis'], tempProject())
    t.ok(res.status !== 0, 'should exit non-zero')
})

/**
 * An environment where `skills add` puts a SKILL.md in place for every
 * skill and known agent it is given, then exits 0, so the built CLI can
 * complete a run with no network. From a local folder, it installs only the
 * skills that are there. This is the same as the fake `run` in `init.ts`.
 * The preload is inherited by every node
 * process the CLI spawns.
 *
 * `gh` is a stub too, so a test can never reach a real GitHub repo. It
 * is logged out unless `loggedIn` is set, and appends the arguments of
 * every other command to `gh.log` in the folder it runs in.
 */
function offlineEnv ({ loggedIn = false } = {}) {
    const dir = tempProject()
    const stub = join(dir, 'stub-skills.mjs')
    writeFileSync(join(dir, 'gh'), [
        '#!/bin/sh',
        `if [ "$1" = auth ]; then exit ${loggedIn ? 0 : 1}; fi`,
        'echo "$@" >> gh.log',
    ].join('\n'), { mode: 0o755 })
    writeFileSync(stub, `
        import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
        import { isAbsolute, join, resolve } from 'node:path'
        if (/skills[\\\\/]bin[\\\\/]cli\\.mjs$/.test(process.argv[1])) {
            const args = process.argv.slice(2)
            const valuesOf = flag => {
                return args.filter((_, i) => args[i - 1] === flag)
            }
            // By URL, because this file is outside the package.
            const { getSupportedAgents } = await import(
                ${JSON.stringify(import.meta.resolve('skills'))}
            )
            const agents = args[0] === 'add' ? valuesOf('-a') : []
            const origin = args[1] ?? ''
            const isPinned = /^[\\w.-]+\\/[\\w.-]+@[0-9a-f]{40}$/.test(origin)
            const isLocal = isAbsolute(origin) || /^\\.\\.?[\\\\/]/.test(origin)
            const skills = valuesOf('--skill').filter(skill => {
                return isPinned || (isLocal &&
                    existsSync(join(resolve(origin), skill, 'SKILL.md')))
            })
            for (const { id, projectSkillsDir } of getSupportedAgents()) {
                if (!agents.includes(id)) continue
                for (const skill of skills) {
                    const folder = join(projectSkillsDir, skill)
                    mkdirSync(folder, { recursive: true })
                    writeFileSync(join(folder, 'SKILL.md'), '')
                }
            }
            process.exit(0)
        }
    `)
    return {
        ...process.env,
        PATH: [dir, process.env.PATH].join(delimiter),
        NODE_OPTIONS: `--import ${pathToFileURL(stub).href}`
    }
}

test('the offline skills CLI installs what it is asked for', t => {
    const dir = tempProject()
    const res = run(['init', '--pack', 'praxis', '--yes',
        '--agent', 'claude-code', '--agent', 'not-an-agent'],
    dir, offlineEnv())
    t.equal(res.status, 0, 'should exit 0')
    for (const folder of ['.agents', '.claude']) {
        for (const skill of [
            'mutation-challenger',
            'proptest-praxis',
            'root-and-branch',
            'write-plans',
        ]) {
            t.ok(existsSync(join(dir, folder, 'skills', skill, 'SKILL.md')),
                `should install ${skill} in ${folder}`)
        }
    }
    t.deepEqual(readdirSync(dir).sort(),
        ['.agents', '.claude', 'AGENTS.md', 'CLAUDE.md'],
        'should create nothing for an unknown agent')
})

test('the built CLI installs the campaign pack with its own fork', t => {
    const dir = tempProject()
    const res = run(['init', '--pack', 'campaign', '--yes',
        '--agent', 'claude-code'], dir, offlineEnv())
    t.equal(res.status, 0, 'should exit 0')
    for (const folder of ['.agents', '.claude']) {
        for (const skill of ['proptest-campaign', 'proptest-praxis']) {
            t.ok(existsSync(join(dir, folder, 'skills', skill, 'SKILL.md')),
                `should install ${skill} in ${folder}`)
        }
    }
})

test('the built CLI writes the tracker docs it ships with', t => {
    for (const tracker of ['local', 'github']) {
        const dir = tempProject()
        const args = ['init', '--pack', 'praxis', '--yes']
        const res = run([...args, '--tracker', tracker], dir, offlineEnv())
        t.equal(res.status, 0, 'should exit 0')
        const docs = join(dir, 'docs', 'agents')
        t.deepEqual(readdirSync(docs).sort(),
            ['domain.md', 'issue-tracker.md', 'triage-labels.md'],
            'should write the three docs')
        const issueTracker = join(docs, 'issue-tracker.md')
        const expected = readFileSync(join(root, 'src', 'docs-templates',
            `issue-tracker.${tracker}.md`), 'utf8')
        t.equal(readFileSync(issueTracker, 'utf8'), expected,
            `should write the ${tracker} version`)

        writeFileSync(issueTracker, 'custom')
        run([...args, '--tracker', tracker], dir, offlineEnv())
        t.equal(readFileSync(issueTracker, 'utf8'), 'custom',
            'should leave an existing doc alone')
        run([...args, '--tracker', tracker, '--force'], dir, offlineEnv())
        t.equal(readFileSync(issueTracker, 'utf8'), expected,
            'should overwrite it with --force')
    }
})

test('the built CLI creates labels only when gh is logged in', t => {
    for (const loggedIn of [true, false]) {
        const dir = tempProject()
        const res = run(['init', '--pack', 'praxis', '--yes',
            '--tracker', 'github'], dir, offlineEnv({ loggedIn }))
        t.equal(res.status, 0, 'should exit 0')
        const log = join(dir, 'gh.log')
        const commands = existsSync(log) ?
            readFileSync(log, 'utf8').trim().split('\n') :
            []
        t.equal(commands.length, loggedIn ? 5 : 0,
            `should fit gh being logged ${loggedIn ? 'in' : 'out'}`)
    }
})

// The built CLI skips hegel's package on platforms it has no build for.
const { hegel } = PACKS
const hegelRuns = 'npm' in hegel && Boolean(
    hegel.npm?.platforms.includes(`${process.platform}-${process.arch}`)
)

test('init runs npm for hegel unless --no-npm is given', t => {
    // A fake npm, first on PATH, that records its arguments.
    const bin = tempProject()
    writeFileSync(join(bin, 'npm'),
        '#!/bin/sh\necho "$@" > npm-args.txt\n', { mode: 0o755 })
    const env = offlineEnv()
    const withNpm = {
        ...env,
        PATH: [bin, process.env.PATH].join(delimiter)
    }
    const project = () => {
        const dir = tempProject()
        writeFileSync(join(dir, 'package.json'), '{}')
        return dir
    }
    const args = ['init', '--pack', 'hegel', '--yes']

    const dir = project()
    t.equal(run(args, dir, withNpm).status, 0, 'should exit 0')
    t.equal(readLog(join(dir, 'npm-args.txt')),
        hegelRuns ? 'install --save-dev @hegeldev/hegel\n' : '',
        'should run npm in the project if hegel has a build')

    const skillsOnly = project()
    t.equal(run([...args, '--no-npm'], skillsOnly, withNpm).status, 0,
        'should exit 0 with --no-npm')
    t.ok(!existsSync(join(skillsOnly, 'npm-args.txt')),
        'should not run npm with --no-npm')
})

// The built CLI disables bombadil on other platforms.
const bombadilRuns = ['linux-x64', 'linux-arm64', 'darwin-arm64']
    .includes(`${process.platform}-${process.arch}`)

/**
 * Write the script of a fake bombadil and return its path. Its setup
 * records the arguments, and its status then reports the skills as
 * present. `before` is code to run first.
 */
function fakeBombadil (folder:string, before = ''):string {
    const script = join(folder, 'fake-bombadil.js')
    writeFileSync(script, `
        ${before}
        // Yarn Classic's loader rejects the node: prefix.
        const fs = require('fs')
        const args = process.argv.slice(2)
        if (args[1] === 'setup') {
            fs.appendFileSync('setup.txt', args.join(' ') + '\\n')
        } else {
            const state = fs.existsSync('setup.txt') ? 'current' : 'missing'
            console.log(JSON.stringify({
                skills: [{ path: '', agents: ['codex'], state }]
            }))
        }
    `)
    return script
}

/** Shell lines that list bombadil in the current folder's package.json. */
const listBombadil = [
    'echo \'{"devDependencies":{"@antithesishq/bombadil":"0"}}\' \\',
    '    > package.json',
]

/** A folder with a fake npm that installs a fake bombadil. */
function fakeNpm ():string {
    const bin = tempProject()
    const script = fakeBombadil(bin)
    writeFileSync(join(bin, 'npm'), [
        '#!/bin/sh',
        'dir=node_modules/@antithesishq/bombadil/bin',
        'mkdir -p $dir',
        `cp '${script}' $dir/bombadil.js`,
        ...listBombadil,
    ].join('\n'), { mode: 0o755 })
    return bin
}

/** The text of a file, or an empty string when there is none. */
function readLog (path:string):string {
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/**
 * Run `init` for bombadil twice in a project, with the package manager in
 * `bin`. The second run finds bombadil set up and leaves it alone.
 */
function checkBombadilSetup (t:Test, dir:string, bin:string) {
    const env = offlineEnv()
    const withFake = { ...env, PATH: [bin, env.PATH].join(delimiter) }
    writeFileSync(join(dir, 'package.json'), '{}')
    for (const name of ['first', 'second']) {
        const res = run(['init', '--pack', 'bombadil', '--yes'], dir, withFake)
        t.equal(res.status, 0, `should exit 0 the ${name} time`)
    }
    t.equal(readLog(join(dir, 'setup.txt')),
        bombadilRuns ? 'skill setup --project --agent codex\n' : '',
        'should run the setup command exactly once')
}

test('init sets bombadil up once with the installed binary', t => {
    checkBombadilSetup(t, tempProject(), fakeNpm())
})

/** What the fake loader says of a script that `exports` leaves out. */
const HIDDEN = 'Package subpath is not defined by exports'

/**
 * A folder with a fake yarn that keeps bombadil and a dependency of it
 * outside of any `node_modules`. It writes a loader that maps both, and
 * records each call in `yarn.txt` in the folder it runs in.
 *
 * The loader of Yarn Classic knows node's modules only by their plain
 * names, so a `.pnp.js` rejects any request with the `node:` prefix.
 *
 * Newer loaders respect a package's `exports`. With `isHidden`, bombadil's
 * leaves its script out, as in the real package.
 */
function fakeYarn (loader:string, { isHidden = false } = {}):string {
    const bin = tempProject()
    const script = fakeBombadil(bin, 'require(\'bombadil-dependency\')')
    const dependency = join(bin, 'dependency.js')
    writeFileSync(dependency, '')
    const files = {
        '@antithesishq/bombadil/bin/bombadil.js': script,
        'bombadil-dependency': dependency,
    }
    const isClassic = basename(loader) === '.pnp.js'
    const loaderSource = join(bin, 'loader.js')
    writeFileSync(loaderSource, `
        const Module = require('module')
        const files = ${JSON.stringify(files)}
        const load = Module._load
        Module._load = function (request, ...rest) {
            if (${isClassic} && request.startsWith('node:')) {
                throw new Error('You cannot require a package ("' + request +
                    '") that is not declared in your dependencies')
            }
            return load.call(this, request, ...rest)
        }
        const resolve = Module._resolveFilename
        Module._resolveFilename = function (request, ...rest) {
            if (${isHidden} && request.startsWith('@antithesishq/')) {
                throw new Error('${HIDDEN}')
            }
            return files[request] ?? resolve.call(this, request, ...rest)
        }
    `)
    writeFileSync(join(bin, 'yarn'), [
        '#!/bin/sh',
        'echo "$@" >> yarn.txt',
        `cp '${loaderSource}' '${loader}'`,
        ...listBombadil,
    ].join('\n'), { mode: 0o755 })
    return bin
}

/** `root` holds the lockfile and the loader, and `dir` is the project. */
function checkPlugNPlay (t:Test, root:string, dir:string, name:string) {
    const loader = join(root, name)
    writeFileSync(join(root, 'yarn.lock'), '')
    writeFileSync(loader, '')
    checkBombadilSetup(t, dir, fakeYarn(loader))
    t.equal(readLog(join(dir, 'yarn.txt')),
        bombadilRuns ? 'add --dev @antithesishq/bombadil\n' : '',
        'should call yarn only the first time')
    t.ok(!existsSync(join(dir, 'node_modules')),
        'should need no node_modules folder')
}

test('init sets bombadil up once in a Plug\'n\'Play project', t => {
    const dir = tempProject()
    checkPlugNPlay(t, dir, dir, '.pnp.cjs')
})

test('init sets bombadil up with the loader of Yarn Classic', t => {
    const dir = tempProject()
    checkPlugNPlay(t, dir, dir, '.pnp.js')
})

test('init reports a bombadil that a Plug\'n\'Play loader can\'t find', t => {
    if (!bombadilRuns) return
    const dir = tempProject()
    const loader = join(dir, '.pnp.cjs')
    const bin = fakeYarn(loader, { isHidden: true })
    const env = offlineEnv()
    writeFileSync(join(dir, 'package.json'), '{}')
    writeFileSync(join(dir, 'yarn.lock'), '')
    writeFileSync(loader, '')
    // The second run finds the package in package.json.
    for (const name of ['first', 'second']) {
        const res = run(['init', '--pack', 'bombadil', '--yes'], dir,
            { ...env, PATH: [bin, env.PATH].join(delimiter) })
        t.ok(res.status !== 0, `should exit non-zero the ${name} time`)
        t.ok(res.stdout.includes(HIDDEN), 'should pass on what the loader says')
        t.ok(!res.stderr.includes('MODULE_NOT_FOUND'),
            'should not run a script that does not exist')
    }
    t.equal(readLog(join(dir, 'yarn.txt')),
        'add --dev @antithesishq/bombadil\n',
        'should call yarn only the first time')
})

/** A workspace folder that is a repository root, and a package in it. */
function tempWorkspace () {
    const root = tempProject()
    const dir = join(root, 'packages', 'app')
    mkdirSync(join(root, '.git'))
    mkdirSync(dir, { recursive: true })
    return { root, dir }
}

test('init sets bombadil up in a Plug\'n\'Play workspace package', t => {
    for (const loader of ['.pnp.cjs', '.pnp.js']) {
        const { root, dir } = tempWorkspace()
        checkPlugNPlay(t, root, dir, loader)
    }
})

test('a Plug\'n\'Play loader above the .git entry is not used', t => {
    const outside = tempProject()
    const dir = join(outside, 'repo')
    mkdirSync(join(dir, '.git'), { recursive: true })
    writeFileSync(join(outside, '.pnp.cjs'), 'throw new Error()')
    checkBombadilSetup(t, dir, fakeNpm())
})

test('an unknown --tracker value exits non-zero', t => {
    const dir = tempProject()
    const res = run(['init', '--pack', 'praxis', '--yes',
        '--tracker', 'not-a-tracker'], dir, offlineEnv())
    t.ok(res.status !== 0, 'should exit non-zero')
    t.deepEqual(readdirSync(dir), [], 'should write nothing')
})

test('--tracker given more than once is rejected before any work', t => {
    for (const second of ['github', 'local']) {
        const dir = tempProject()
        const res = run(['init', '--pack', 'praxis', '--yes',
            '--tracker', 'local', '--tracker', second],
        dir, offlineEnv({ loggedIn: true }))
        t.ok(res.status !== 0, 'should exit non-zero')
        // The plan goes to stdout, and the `gh` stub logs to the project.
        t.equal(res.stdout, '', 'should stop before planning')
        t.deepEqual(readdirSync(dir), [],
            'should write nothing and run no gh command')
    }
})

/**
 * Install the built CLI in a temp folder next to a stub `skills` package.
 * The stub writes its arguments to `args.json` in the project, so the real
 * CLI can run to the end without the network. It knows no agents, so no
 * skill ever counts as installed.
 */
function cliWithStubSkills ():string {
    const dir = mkdtempSync(join(tmpdir(), 'proptest-stub-'))
    const modules = join(dir, 'node_modules')
    mkdirSync(join(dir, 'dist'))
    mkdirSync(join(modules, 'skills', 'bin'), { recursive: true })
    for (const dep of ['yargs', '@inquirer']) {
        symlinkSync(join(root, 'node_modules', dep), join(modules, dep))
    }
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    writeFileSync(join(modules, 'skills', 'package.json'),
        '{"name":"skills","type":"module","main":"index.mjs"}')
    writeFileSync(join(modules, 'skills', 'index.mjs'),
        'export const getSupportedAgents = () => []')
    writeFileSync(join(modules, 'skills', 'bin', 'cli.mjs'), [
        "import { writeFileSync } from 'node:fs'",
        "writeFileSync('args.json', JSON.stringify(process.argv.slice(2)))",
    ].join('\n'))
    const cli = join(dir, 'dist', 'cli.js')
    copyFileSync(cliPath, cli)
    return cli
}

test('init accepts --agent more than once', t => {
    const dir = tempProject()
    const res = spawnSync(process.execPath, [
        cliWithStubSkills(), 'init', '--pack', 'praxis', '--yes',
        '--agent', 'claude-code', '--agent', 'cursor',
    ], { cwd: dir, encoding: 'utf8' })
    t.equal(res.status, 0, 'should exit 0\n' + res.stderr)
    const args:string[] = JSON.parse(
        readFileSync(join(dir, 'args.json'), 'utf8'))
    const agents = args.filter((_, i) => args[i - 1] === '-a')
    t.deepEqual(agents.sort(), ['claude-code', 'cursor', 'universal'],
        'should pass every agent to the skills CLI')
})

test('init accepts --pack more than once', t => {
    // Without --yes each run only prints its plan, so equal output means
    // the same packs reached `init`.
    const planFor = (...packs:string[]) => run(
        ['init', ...packs.flatMap(p => ['--pack', p])],
        tempProject()
    ).stdout
    const campaign = planFor('campaign')
    t.ok(campaign && campaign !== planFor('praxis'),
        'should print a different plan for each pack')
    t.equal(planFor('praxis', 'campaign'), campaign,
        'should use a pack given last')
    t.equal(planFor('campaign', 'praxis'), campaign,
        'should use a pack given first')
})

test('init accepts a boolean flag more than once', t => {
    const dir = tempProject()
    const res = run(['init', '--pack', 'praxis', '--yes', '--yes'],
        dir, offlineEnv())
    t.equal(res.status, 0, 'should exit 0')
    t.ok(existsSync(join(dir, 'AGENTS.md')), 'should run the install')
})

// End to end against the real skills CLI and network. Opt-in.
if (process.env.PROPTEST_E2E) {
    test('e2e: init --pack campaign --yes installs the pack', t => {
        const dir = tempProject()
        const res = run(['init', '--pack', 'campaign', '--yes'], dir)
        t.equal(res.status, 0, 'should exit 0')
        for (const skill of [
            'proptest-campaign',
            'proptest-praxis',
            'mutation-challenger',
            'root-and-branch',
            'write-agent-prompts',
            'write-reports',
            'write-plans',
        ]) {
            t.ok(existsSync(join(dir, '.agents', 'skills', skill, 'SKILL.md')),
                `should install ${skill}`)
        }
    })

    test('e2e: init --pack praxis --yes installs the pack', t => {
        const dir = tempProject()
        const res = run(['init', '--pack', 'praxis', '--yes'], dir)
        t.equal(res.status, 0, 'should exit 0')
        for (const skill of [
            'proptest-praxis',
            'mutation-challenger',
            'root-and-branch',
            'write-plans',
        ]) {
            t.ok(existsSync(join(dir, '.agents', 'skills', skill, 'SKILL.md')),
                `should install ${skill}`)
        }
    })

    test('e2e: init --pack hegel --yes installs from both repos', t => {
        const dir = tempProject()
        const res = run(['init', '--pack', 'hegel', '--yes'], dir)
        t.equal(res.status, 0, 'should exit 0')
        const installed = readdirSync(join(dir, '.agents', 'skills'))
        t.deepEqual(installed.sort(),
            ['antithesis-research', 'hegel', 'hegel-review'],
            'should install exactly the hegel and research skills')
    })

    test('e2e: --agent claude-code links the skills for Claude Code', t => {
        const dir = tempProject()
        const res = run(['init', '--pack', 'praxis', '--yes',
            '--agent', 'claude-code'], dir)
        t.equal(res.status, 0, 'should exit 0')
        const link = join(dir, '.claude', 'skills', 'proptest-praxis')
        t.ok(lstatSync(link).isSymbolicLink(), 'should be a symlink')
        t.equal(realpathSync(link), realpathSync(
            join(dir, '.agents', 'skills', 'proptest-praxis')),
        'should point at the shared skill folder')
    })
}

/** Paths of every file under a folder, relative to it. */
function filesIn (folder:string):string[] {
    return readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter(path => lstatSync(join(folder, path)).isFile())
        .sort()
}

test('the build ships every file of the bundled skills', t => {
    const built = filesIn(join(root, 'dist', 'skills'))
    t.ok(built.includes(join('proptest-campaign', 'SKILL.md')),
        'should ship the campaign skill')
    t.deepEqual(built, filesIn(join(root, 'src', 'skills')),
        'should hold the same files as src/skills')
})

test('the skills CLI dependency is pinned to an exact version', t => {
    const range = pkg.dependencies.skills
    t.ok(/^\d+\.\d+\.\d+$/.test(range),
        `should be an exact version, got "${range}"`)
})

// Keep this test last: the nested run rebuilds dist/.
test('the test script runs without node_modules/.bin on PATH', t => {
    if (process.env.PROPTEST_NESTED_TEST_RUN) {
        t.ok(true, 'skipped inside the nested run')
        return
    }
    // Only node, npm and system tools, as when run directly from a shell.
    const PATH = [dirname(process.execPath), '/usr/bin', '/bin']
        .join(delimiter)
    const res = spawnSync('bash', [join(root, 'scripts', 'test.sh')], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH, PROPTEST_NESTED_TEST_RUN: '1' }
    })
    t.equal(res.status, 0, 'should exit 0\n' + res.stderr)
})
