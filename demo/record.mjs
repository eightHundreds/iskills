#!/usr/bin/env node
/**
 * Record deterministic, privacy-safe README demo GIFs using VHS.
 * Uses a disposable collection under tmp/demo and never touches ~/.config/iskills.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const tmpRoot = join(repoRoot, 'tmp', 'demo');
const seedScript = join(repoRoot, 'demo', 'seed.mjs');
const cliEntry = join(repoRoot, 'bin', 'iskills.js');
const rel = (path) => relative(repoRoot, path);

const variants = [
  {
    locale: 'en',
    output: join(repoRoot, 'demo', 'demo.gif'),
    tape: join(tmpRoot, 'demo-en.tape'),
    shotPrefix: 'en',
  },
  {
    locale: 'zh',
    output: join(repoRoot, 'demo', 'demo-zh.gif'),
    tape: join(tmpRoot, 'demo-zh.tape'),
    shotPrefix: 'zh',
  },
];

function buildTape({ locale, tapePath, outputPath, shotPrefix, captureShots }) {
  const lc = locale === 'zh' ? 'zh_CN.UTF-8' : 'en_US.UTF-8';
  const setupCmd = `export PS1="$ " LC_ALL=${lc} LANG=${lc} HOME=${join(tmpRoot, 'home')} XDG_CONFIG_HOME=${join(tmpRoot, 'config')} XDG_STATE_HOME=${join(tmpRoot, 'state')} XDG_DATA_HOME=${join(tmpRoot, 'data')} XDG_CACHE_HOME=${join(tmpRoot, 'cache')} && cd ${join(tmpRoot, 'project')} && clear`;
  const lines = [
    `Output ${rel(outputPath)}`,
    'Set FontSize 14',
    'Set Width 1440',
    'Set Height 820',
    'Set Padding 22',
    'Set Framerate 24',
    'Set Theme "Catppuccin Mocha"',
    'Set Shell "zsh"',
    'Set TypingSpeed 40ms',
    'Hide',
    `Type '${setupCmd}'`,
    'Enter',
    'Sleep 400ms',
    'Show',
    'Type "iskills"',
    'Sleep 250ms',
    'Enter',
    'Sleep 2400ms',
  ];

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-1-home.png`))}`);

  lines.push(
    // Browse collection skills
    'Down',
    'Sleep 550ms',
    'Down',
    'Sleep 650ms',
    // Jump to Tags column and filter by tag
    'Left',
    'Sleep 450ms',
    'Down',
    'Sleep 450ms',
    'Down',
    'Sleep 700ms'
  );

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-2-tag.png`))}`);

  lines.push(
    // Return to All tag and move back to list
    'Up',
    'Sleep 250ms',
    'Up',
    'Sleep 350ms',
    'Right',
    'Sleep 400ms',
    // Filter by keyword
    'Type "/release"',
    'Sleep 650ms',
    'Enter',
    'Sleep 450ms',
    // Select release-notes and open Install Review
    'Down',
    'Sleep 450ms',
    'Space',
    'Sleep 550ms'
  );

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-3-select.png`))}`);

  lines.push(
    'Enter',
    'Sleep 900ms'
  );

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-4-install.png`))}`);

  lines.push(
    // Step through Location -> Method -> Target dirs -> Confirm
    'Enter',
    'Sleep 550ms',
    'Enter',
    'Sleep 650ms',
    'Enter',
    'Sleep 750ms',
    'Enter',
    'Sleep 1300ms'
  );

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-5-installed.png`))}`);

  lines.push(
    // Switch to Project tab to verify installed symlinks
    'Left',
    'Sleep 350ms',
    'Left',
    'Sleep 350ms',
    'Left',
    'Sleep 400ms',
    'Left',
    'Sleep 900ms'
  );

  if (captureShots) lines.push(`Screenshot ${rel(join(tmpRoot, `${shotPrefix}-6-project.png`))}`);

  lines.push(
    // Switch agent sub-tab in Project
    'Down',
    'Sleep 350ms',
    'Right',
    'Sleep 1500ms',
    'Hide',
    'Type "q"',
    'Sleep 400ms'
  );

  return writeFile(tapePath, `${lines.join('\n')}\n`, 'utf8');
}

const captureShots = process.argv.includes('--screenshots');
const keepTmp = process.argv.includes('--keep-tmp') || captureShots;
const requestedLocale = process.argv.find((arg) => arg.startsWith('--locale='))?.split('=')[1];

// Expose a tiny wrapper bin so the user types `iskills` cleanly in the demo.
const fakeBin = join(tmpRoot, 'bin');

for (const variant of variants) {
  if (requestedLocale && variant.locale !== requestedLocale) continue;
  execFileSync(process.execPath, [seedScript, tmpRoot], {
    stdio: 'ignore',
    env: { ...process.env, DEMO_LOCALE: variant.locale },
  });
  await mkdir(fakeBin, { recursive: true });
  const wrapper = join(fakeBin, 'iskills');
  await writeFile(wrapper, `#!/bin/sh\nexec node ${JSON.stringify(cliEntry)} "$@"\n`, {
    encoding: 'utf8',
    mode: 0o755,
  });

  await buildTape({
    locale: variant.locale,
    tapePath: variant.tape,
    outputPath: variant.output,
    shotPrefix: variant.shotPrefix,
    captureShots,
  });

  // Prepend fakeBin to PATH via wrapper script invoked by vhs
  const vhsEnv = {
    ...process.env,
    PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
  };
  execFileSync('vhs', [rel(variant.tape)], { stdio: 'inherit', env: vhsEnv, cwd: repoRoot });
  console.log(`Recorded ${variant.output}`);
}

if (!keepTmp) {
  await rm(tmpRoot, { recursive: true, force: true });
}
