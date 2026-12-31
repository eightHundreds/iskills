import { DomainError } from '../domain/errors.js';

/** Bare plugin is the human entry; all actions route before the TUI loads. */
export async function commandPlugin(argv: string[]): Promise<void> {
  if (argv.length) throw new DomainError('cli.unknownPluginCommand', { command: argv[0]! });
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new DomainError('plugin.ttyRequired');
  const { runPluginBrowserApp } = await import('../ui/plugin/index.js');
  await runPluginBrowserApp();
}
