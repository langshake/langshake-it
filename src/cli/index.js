#!/usr/bin/env node
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import { spawnSync } from 'child_process';

import { generate } from '../core/generate.js';
import { verify } from '../core/verify.js';
import { CONFIG_FILE, DEFAULTS, GENERATOR, loadConfig, resolveOptions, saveConfig } from '../core/config.js';
import { detectBaseUrl } from '../core/baseUrl.js';
import { parseHtmlFile } from '../core/generateSchema.js';

const EXAMPLE_CONTEXT = {
  summary: 'One or two sentences that tell AI agents what this site is and who it is for.',
  principles: ['Accuracy: structured data is generated from the published pages on every build.'],
  usage_notes: [
    'Use /.well-known/llm.json to discover every JSON-LD module and verify it with its checksum and the Merkle root.',
    'llm_context is descriptive and unverified; rely on the module data for facts.',
  ],
};

/** Options shared by all commands. No yargs defaults: unset flags must not override the config file. */
const sharedOptions = {
  input: { alias: 'i', type: 'string', describe: 'Build output directory to scan for HTML', defaultDescription: DEFAULTS.input },
  out: { alias: 'o', type: 'string', describe: 'Directory for per-page JSON-LD modules', defaultDescription: DEFAULTS.out },
  llm: { type: 'string', describe: 'Path of the .well-known/llm.json index', defaultDescription: DEFAULTS.llm },
  'base-url': { alias: 'u', type: 'string', describe: 'Public site URL, e.g. https://example.com', defaultDescription: 'auto-detected' },
  'llms-txt': { type: 'string', describe: 'Path of the generated llms.txt (--no-llms-txt to skip)', defaultDescription: '<web root>/llms.txt' },
  context: { type: 'string', describe: 'Optional site context merged into llm.json', defaultDescription: DEFAULTS.context },
  exclude: { type: 'array', string: true, describe: 'Extra glob patterns to skip, relative to --input' },
  config: { alias: 'c', type: 'string', describe: 'Config file', defaultDescription: CONFIG_FILE },
  json: { type: 'boolean', describe: 'Print a machine-readable JSON report on stdout' },
  quiet: { alias: 'q', type: 'boolean', describe: 'Only print errors' },
  verbose: { alias: 'v', type: 'boolean', describe: 'List every file' },
};

const generateOptions = {
  build: { alias: 'b', type: 'string', describe: 'Command to build the site first, e.g. "npm run build"' },
  force: { alias: 'f', type: 'boolean', describe: 'Rewrite every file, and replace a hand-written llms.txt' },
  'dry-run': { alias: 'n', type: 'boolean', describe: 'Show what would change without writing' },
  prune: { type: 'boolean', describe: 'Delete modules for pages that no longer exist (--no-prune to keep)', defaultDescription: 'true' },
  concurrency: { type: 'number', describe: 'Pages parsed in parallel', defaultDescription: String(DEFAULTS.concurrency) },
};

/** Map parsed argv to API option names, leaving unset flags undefined. */
function explicitOptions(argv) {
  return {
    input: argv.input,
    out: argv.out,
    llm: argv.llm,
    baseUrl: argv.baseUrl,
    llmsTxt: argv.llmsTxt,
    context: argv.context,
    exclude: argv.exclude,
    prune: argv.prune,
    concurrency: argv.concurrency,
    force: argv.force,
    dryRun: argv.dryRun,
  };
}

function makeLogger(argv) {
  const silent = argv.json || argv.quiet;
  return {
    info: (msg) => !silent && console.log(msg),
    detail: (msg) => !silent && argv.verbose && console.log(msg),
    warn: (msg) => !argv.json && console.warn(chalk.yellow(msg)),
    error: (msg) => console.error(chalk.red(msg)),
  };
}

async function readConfigOrExit(argv, log) {
  try {
    return await loadConfig(process.cwd(), argv.config || CONFIG_FILE);
  } catch (err) {
    log.error(err.message);
    process.exit(2);
  }
}

function runBuild(command, log) {
  if (process.env.npm_lifecycle_event === 'postbuild') {
    log.warn('Ignoring --build inside a postbuild script, to avoid running the build twice.');
    return;
  }
  log.info(chalk.blue(`Building: ${command}`));
  const result = spawnSync(command, { stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    log.error(`Build failed with exit code ${result.status}.`);
    process.exit(result.status || 1);
  }
}

const rel = (p) => path.relative(process.cwd(), p) || '.';

async function runGenerate(argv) {
  const log = makeLogger(argv);
  const fileConfig = await readConfigOrExit(argv, log);
  const build = argv.build ?? fileConfig.build;
  if (build) runBuild(build, log);

  const report = await generate(explicitOptions(argv), fileConfig);

  if (argv.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }

  const verb = report.dryRun ? 'would write' : 'wrote';
  log.info(chalk.bold(`langshakeit ${GENERATOR.version}`) + chalk.gray(`  ${report.baseUrl} (${report.baseUrlSource})`));
  for (const f of report.written) log.detail(chalk.green(`  ${verb} ${f}`));
  for (const f of report.unchanged) log.detail(chalk.gray(`  unchanged ${f}`));
  for (const s of report.skipped) log.detail(chalk.gray(`  skipped ${s.file}: ${s.reason}`));
  for (const f of report.pruned) log.detail(chalk.yellow(`  ${report.dryRun ? 'would remove' : 'removed'} ${f}`));
  if (report.llmsTxt?.skipped) log.warn(`llms.txt not written: ${report.llmsTxt.skipped}`);
  for (const e of report.errors) log.error(`${e.file}: ${e.message}`);
  if (isPlaceholderBase(report)) {
    log.warn('No public URL found, so module links point at http://localhost. Set it once with: langshakeit init --base-url https://your-site.com');
  }
  if (report.pagesScanned === 0 && report.errors.length === 0) log.warn(`No HTML pages found in ${rel(report.input)}.`);

  const parts = [
    `${report.modules.length} modules`,
    `${report.written.length} ${report.dryRun ? 'to write' : 'written'}`,
    `${report.unchanged.length} unchanged`,
  ];
  if (report.pruned.length) parts.push(`${report.pruned.length} ${report.dryRun ? 'to remove' : 'removed'}`);
  if (report.skipped.length) parts.push(`${report.skipped.length} pages skipped`);
  log.info(`${parts.join(', ')} in ${report.durationMs} ms`);
  log.info(
    chalk.gray(
      `  ${rel(report.llm.file)} ${report.llm.written ? (report.dryRun ? 'would change' : 'updated') : 'unchanged'}` +
        (report.llmsTxt && !report.llmsTxt.skipped
          ? `, ${rel(report.llmsTxt.file)} ${report.llmsTxt.written ? (report.dryRun ? 'would change' : 'updated') : 'unchanged'}`
          : ''),
    ),
  );
  process.exit(report.ok ? 0 : 1);
}

function isPlaceholderBase(report) {
  return report.baseUrlSource === 'default';
}

async function runVerify(argv) {
  const log = makeLogger(argv);
  const fileConfig = await readConfigOrExit(argv, log);
  const result = await verify(explicitOptions(argv), fileConfig);
  const stale = argv.strict && result.stale?.length > 0;
  const ok = result.ok && !stale;

  if (argv.json) {
    console.log(JSON.stringify({ ...result, ok }, null, 2));
    process.exit(ok ? 0 : 1);
  }
  for (const e of result.errors) log.error(`  ${e}`);
  if (result.stale?.length) {
    const print = argv.strict ? log.error : log.warn;
    print(`Out of date with the build output. Run langshakeit to refresh:`);
    for (const s of result.stale) print(`  ${s}`);
  }
  if (result.ok) log.info(chalk.green(`Verified ${result.modules} modules, Merkle root ${result.merkleRoot}`));
  else log.error(`Verification failed with ${result.errors.length} error(s).`);
  process.exit(ok ? 0 : 1);
}

async function runInit(argv) {
  const log = makeLogger(argv);
  const existing = await readConfigOrExit(argv, log);
  const options = resolveOptions(existing, explicitOptions(argv));
  if (!options.baseUrl) {
    const inputDir = path.resolve(options.input);
    const home = (await fs.pathExists(path.join(inputDir, 'index.html'))) ? await parseHtmlFile(path.join(inputDir, 'index.html')) : null;
    options.baseUrl = (await detectBaseUrl(inputDir, home))?.url;
  }
  if (argv.build) options.build = argv.build;
  const configPath = await saveConfig(options);
  log.info(chalk.green(`Wrote ${rel(configPath)}`));
  const contextPath = path.resolve(options.context || DEFAULTS.context);
  if (!(await fs.pathExists(contextPath))) {
    await fs.writeJson(contextPath, EXAMPLE_CONTEXT, { spaces: 2 });
    log.info(chalk.green(`Wrote ${rel(contextPath)} (edit it to describe your site)`));
  }
  if (!options.baseUrl) log.warn('Set your public URL in langshake.config.json ("base-url") or pass --base-url.');
  log.info(`Next: build your site, then run ${chalk.bold('langshakeit')}. Add it to "postbuild" to run on every build.`);
}

yargs(hideBin(process.argv))
  .scriptName('langshakeit')
  .usage('$0 [command] [options]\n\nGenerate verifiable JSON-LD modules, .well-known/llm.json and llms.txt from a built static site.')
  .options(sharedOptions)
  .command(['generate', '$0'], 'Generate modules, llm.json and llms.txt (default)', (y) => y.options(generateOptions), runGenerate)
  .command('verify', 'Check checksums and the Merkle root, and whether files are stale', (y) =>
    y.option('strict', { type: 'boolean', describe: 'Also fail when files are out of date with the build output' }), runVerify)
  .command('init', `Create ${CONFIG_FILE} and llm_context.json`, (y) => y.option('build', generateOptions.build), runInit)
  .example('$0', 'Use langshake.config.json, or defaults: out/ -> public/langshake')
  .example('$0 -i dist -u https://example.com', 'Astro/Vite output with an explicit URL')
  .example('$0 --dry-run --verbose', 'Preview changes')
  .example('$0 verify --strict', 'CI check: files intact and up to date')
  .example('$0 --json', 'Report for scripts and AI agents')
  .strictCommands()
  .strictOptions()
  .alias('h', 'help')
  .version(GENERATOR.version)
  .wrap(Math.min(110, process.stdout.columns || 110))
  .fail((msg, err) => {
    if (err) throw err;
    console.error(chalk.red(msg));
    console.error(`Run ${chalk.bold('langshakeit --help')} for usage.`);
    process.exit(2);
  })
  .parseAsync()
  .catch((err) => {
    console.error(chalk.red(err.stack || err.message));
    process.exit(1);
  });
