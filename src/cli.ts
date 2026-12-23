#!/usr/bin/env node
import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import { init, TRACKERS, type Tracker } from './init.js'
import { realEnv } from './env.js'
import { selectAnswers } from './prompts.js'
import { PACK_NAMES, type PackName } from './manifest.js'

await yargs(hideBin(process.argv))
    .scriptName('proptest')
    .usage('Usage: $0 <command> [options]')
    // Otherwise yargs reads `--no-npm` as `npm: false` and the `no-npm`
    // option is never set.
    .parserConfiguration({ 'boolean-negation': false })
    .command(
        'init',
        'Install property-testing skills and tools into this project',
        (y:any) => y
            .option('pack', {
                type: 'array',
                string: true,
                choices: PACK_NAMES,
                describe: 'Packs to install (repeatable)',
            })
            .option('tracker', {
                type: 'string',
                choices: TRACKERS,
                describe: 'Issue tracker convention to write docs for',
            })
            .option('force', {
                type: 'boolean',
                default: false,
                describe: 'Reinstall skills and overwrite generated docs ' +
                    'that already exist',
            })
            .option('agent', {
                type: 'array',
                string: true,
                describe: 'Agents to install for (repeatable). Takes any ' +
                    'agent name the skills CLI knows. universal is ' +
                    'always included.',
            })
            .option('no-npm', {
                type: 'boolean',
                default: false,
                describe: 'Install skills only, and print the npm ' +
                    'commands instead of running them',
            })
            .option('yes', {
                type: 'boolean',
                default: false,
                describe: 'Install without asking for consent',
            })
            // yargs collects a repeated string option into a list, even
            // when the same value is given twice.
            .check((argv:{ tracker?:Tracker|Tracker[] }) => {
                if (Array.isArray(argv.tracker)) {
                    throw new Error('Give --tracker only once.')
                }
                return true
            }),
        async (argv:{
            pack?:PackName[];
            agent?:string[];
            tracker?:Tracker;
            force:boolean;
            noNpm:boolean;
            yes:boolean;
        }) => {
            const env = realEnv()
            const answers = await selectAnswers(
                {
                    pack: argv.pack,
                    agent: argv.agent,
                    tracker: argv.tracker,
                    force: argv.force,
                    noNpm: argv.noNpm,
                    yes: argv.yes,
                },
                process.cwd(),
                env
            )
            const result = await init(answers, process.cwd(), env)
            process.exitCode = result.ok ? 0 : 1
        }
    )
    .demandCommand(1, 'Name a command. See --help.')
    .strictCommands()
    .help()
    .alias('h', 'help')
    .parseAsync()
