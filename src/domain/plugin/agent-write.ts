import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import {
  OperationFailure,
  operationError,
  type OperationResult,
} from '../operation.js';
import {
  conflictItem,
  executeWrites,
  requireAuthorization,
  type PlannedWrite,
} from '../agent-write.js';
import {
  listCollectedPlugins,
  readCollectedPlugins,
  readCollectedPlugin,
} from './collection.js';
import {
  installCollectedPlugin,
  pluginInstallIsCurrent,
  pluginSelectorEntry,
  readAllPluginLocations,
  scanContext,
  selectPluginLocations,
} from './install.js';
import {
  isPluginAgentId,
  pluginAgentDestination,
  pluginAgentIds,
  pluginAgentRoot,
  pluginDirectoryExists,
} from './agents.js';
import { readPluginPackage } from './manifest.js';
import { readPluginInstallState } from './state.js';
import {
  editCollectedPlugin,
  importGitPlugin,
  importLocalPlugin,
  removeCollectedPlugin,
  renamePluginTag,
  updateCollectedPlugin,
} from './write.js';
import type { PluginScope } from './types.js';

export interface PluginWriteRequest {
  command: string;
  project: string;
  names: string[];
  options: Record<string, string | string[] | boolean>;
  signal: AbortSignal;
}

function stringOption(
  options: Record<string, string | string[] | boolean>,
  key: string,
): string | undefined {
  const value = options[key];
  return typeof value === 'string' ? value : undefined;
}

function listOption(
  options: Record<string, string | string[] | boolean>,
  key: string,
): string[] {
  const value = options[key];
  return Array.isArray(value) ? value : [];
}

function boolOption(
  options: Record<string, string | string[] | boolean>,
  key: string,
): boolean {
  return options[key] === true;
}

function parseScope(options: Record<string, string | string[] | boolean>): PluginScope {
  const scope = stringOption(options, 'scope');
  if (!scope)
    throw new OperationFailure(
      'usage.invalidArguments',
      'Plugin add requires --scope.',
      { requiredFlags: ['--scope'] },
      2,
    );
  if (scope !== 'project' && scope !== 'global')
    throw new OperationFailure(
      'usage.invalidArguments',
      'Invalid scope.',
      { scope },
      2,
    );
  return scope;
}

async function assertReadableCollection(): Promise<void> {
  const { issues } = await readCollectedPlugins();
  if (issues.length)
    throw new OperationFailure(
      'execution.readFailed',
      'The plugin collection contains unreadable entries.',
      { issues },
      1,
    );
}

function conflictFor(
  item: Record<string, unknown>,
  code: string,
  details: Record<string, unknown>,
): Record<string, unknown> {
  return conflictItem(item, code, details);
}

async function planImport(
  options: Record<string, string | string[] | boolean>,
  signal: AbortSignal,
  project: string,
): Promise<PlannedWrite[]> {
  const git = stringOption(options, 'git');
  const local = stringOption(options, 'local');
  if (Boolean(git) === Boolean(local))
    throw new OperationFailure(
      'usage.invalidArguments',
      'Plugin import requires exactly one of --git or --local.',
      {},
      2,
    );
  const sourcePath = stringOption(options, 'path') ?? '.';
  const tags = listOption(options, 'tag');
  const replace = boolOption(options, 'replace');

  if (local) {
    const localPath = resolve(project, local);
    const pkg = await readPluginPackage(localPath);
    const existing = await readCollectedPlugin(pkg.manifest.name).catch(() => undefined);
    let sameSource = false;
    if (existing?.source.type === 'local' && existing.source.path) {
      sameSource = await Promise.all([
        realpath(existing.source.path).catch(() => existing.source.path),
        realpath(localPath).catch(() => localPath),
      ]).then(([left, right]) => left === right);
    }
    if (existing && !sameSource && !replace)
      return [
        {
          item: conflictFor(
            { name: pkg.manifest.name, action: 'import' },
            'conflict.sameName',
            { name: pkg.manifest.name, requiredFlags: ['--replace'] },
          ),
          execute: async () => {},
        },
      ];
    if (existing && sameSource && existing.hash === pkg.hash)
      return [
        {
          item: {
            name: pkg.manifest.name,
            action: 'import',
            status: 'unchanged',
            reason: 'same-content',
          },
          execute: async () => {},
        },
      ];
    const item: Record<string, unknown> = {
      name: pkg.manifest.name,
      action: 'import',
      status: 'planned',
      source: { type: 'local', path: localPath },
      version: pkg.manifest.version ?? null,
      skills: pkg.skills.map((skill) => skill.name),
      mcps: pkg.mcps.map((mcp) => mcp.name),
      warnings: pkg.warnings,
    };
    return [
      {
        item,
        execute: async () => {
          const imported = await importLocalPlugin(
            localPath,
            { allowReplace: replace, tags },
            false,
          );
          item.warnings = imported.warnings;
        },
      },
    ];
  }

  const item: Record<string, unknown> = {
    name: null,
    action: 'import',
    status: 'planned',
    source: { type: 'git', url: git, path: sourcePath },
  };
  return [{
    item,
    execute: async () => {
      if (signal.aborted)
        throw new OperationFailure(
          'execution.interrupted',
          'The operation was interrupted.',
          {},
          130,
          'inspect-state',
        );
      const imported = await importGitPlugin(git!, sourcePath, { allowReplace: replace, tags }, false);
      item.name = imported.name;
      item.version = imported.version ?? null;
      item.warnings = imported.warnings;
      item.reason = imported.status === 'unchanged' ? 'same-content' : undefined;
      if (item.reason === undefined) delete item.reason;
    },
  }];
}

async function planAdd(
  names: string[],
  options: Record<string, string | string[] | boolean>,
  project: string,
): Promise<PlannedWrite[]> {
  if (!names.length || !listOption(options, 'agent').length || !stringOption(options, 'scope'))
    throw new OperationFailure(
      'usage.invalidArguments',
      'Plugin add requires names, --agent and --scope.',
      {},
      2,
    );
  const scope = parseScope(options);
  const agents = [...new Set(listOption(options, 'agent'))];
  const replace = boolOption(options, 'replace');
  const ctx = scanContext(process.env.HOME || homedir(), project);
  const plugins = await listCollectedPlugins();
  const locations = await readAllPluginLocations(ctx);
  const state = await readPluginInstallState();
  const plans: PlannedWrite[] = [];
  for (const name of names) {
    const plugin = plugins.find((entry) => entry.name === name);
    if (!plugin)
      throw new OperationFailure(
        'usage.selectionNotFound',
        'The plugin is not collected.',
        { name },
        2,
      );
    for (const agent of agents) {
      if (!isPluginAgentId(agent))
        throw new OperationFailure(
          'usage.unsupportedCapability',
          'The Agent does not support Agent Plugins.',
          { agent, supported: pluginAgentIds() },
          2,
        );
      const root = pluginAgentRoot(agent, scope, ctx);
      const item: Record<string, unknown> = {
        name,
        action: 'add',
        agent,
        scope,
      };
      if (!root)
        throw new OperationFailure(
          'usage.unsupportedCapability',
          'The Agent does not support this plugin scope.',
          { agent, scope },
          2,
        );
      const destination = pluginAgentDestination(agent, scope, name, ctx, plugin.version) ?? '';
      const record = state.installs.find(
        (entry) => entry.plugin === name && entry.agent === agent && entry.scope === scope,
      );
      const candidates = locations.filter(
        (entry) => entry.plugin === name && entry.agent === agent && entry.scope === scope,
      );
      const installed =
        (record ? candidates.find((entry) => entry.path === record.path) : undefined) ??
        candidates[0];
      if (installed && (await pluginInstallIsCurrent(plugin, record))) {
        plans.push({
          item: { ...item, status: 'unchanged', reason: 'same-content', path: destination },
          execute: async () => {},
        });
        continue;
      }
      const sharedTarget = agent === 'agents' || agent === 'codex';
      const targetMatches =
        sharedTarget && destination && (await pluginDirectoryExists(destination))
          ? await readPluginPackage(destination)
              .then(
                (targetPkg) =>
                  targetPkg.manifest.name === name && targetPkg.hash === plugin.hash,
              )
              .catch(() => false)
          : false;
      if (installed && !replace && !targetMatches) {
        plans.push({
          item: conflictFor(
            { ...item, path: destination },
            'conflict.targetExists',
            { path: destination, requiredFlags: ['--replace'] },
          ),
          execute: async () => {},
        });
        continue;
      }
      if (
        !installed &&
        destination &&
        !replace &&
        !targetMatches &&
        (await pluginDirectoryExists(destination))
      ) {
        plans.push({
          item: conflictFor(
            { ...item, path: destination },
            'conflict.targetExists',
            { path: destination, requiredFlags: ['--replace'] },
          ),
          execute: async () => {},
        });
        continue;
      }
      const plannedItem: Record<string, unknown> = {
        ...item,
        status: 'planned',
        path: destination,
      };
      plans.push({
        item: plannedItem,
        execute: async () => {
          const result = await installCollectedPlugin(plugin, { agent, scope }, ctx, replace);
          if (result.status === 'conflict')
            throw new OperationFailure(
              'conflict.targetExists',
              'The plugin target already exists.',
              { path: result.path },
              3,
            );
          plannedItem.path = result.path;
          if (result.sourcePath) plannedItem.sourcePath = result.sourcePath;
        },
      });
    }
  }
  return plans;
}

async function planUninstall(
  selectors: string[],
  options: Record<string, string | string[] | boolean>,
  project: string,
): Promise<PlannedWrite[]> {
  requireAuthorization(boolOption(options, 'yes'), boolOption(options, 'dry-run'), selectors);
  if (!selectors.length)
    throw new OperationFailure(
      'usage.selectionRequired',
      'Select plugin locations to uninstall.',
      {},
      2,
    );
  const ctx = scanContext(process.env.HOME || homedir(), project);
  const entries = await selectPluginLocations(selectors, ctx);
  return entries.map((entry) => ({
    item: {
      selector: entry.selector,
      plugin: entry.plugin,
      agent: entry.agent,
      scope: entry.scope,
      path: entry.path,
      action: 'uninstall',
      status: 'planned',
    },
    execute: async () => {
      const { uninstallPlugin } = await import('./install.js');
      await uninstallPlugin(entry, ctx);
    },
  }));
}

async function planRemove(
  names: string[],
  options: Record<string, string | string[] | boolean>,
): Promise<PlannedWrite[]> {
  requireAuthorization(boolOption(options, 'yes'), boolOption(options, 'dry-run'), names);
  if (!names.length)
    throw new OperationFailure(
      'usage.selectionRequired',
      'Select plugin names to remove.',
      {},
      2,
    );
  const plugins = await listCollectedPlugins();
  return names.map((name) => {
    if (!plugins.some((entry) => entry.name === name))
      throw new OperationFailure(
        'usage.selectionNotFound',
        'The plugin is not collected.',
        { name },
        2,
      );
    return {
      item: { name, action: 'remove', status: 'planned' },
      execute: async () => {
        await removeCollectedPlugin(name, false);
      },
    };
  });
}

async function planEdit(
  names: string[],
  options: Record<string, string | string[] | boolean>,
): Promise<PlannedWrite[]> {
  const tagsRaw = stringOption(options, 'tags');
  const add = listOption(options, 'add-tag');
  const remove = listOption(options, 'remove-tag');
  const note = stringOption(options, 'note');
  if (tagsRaw !== undefined && (add.length || remove.length))
    throw new OperationFailure(
      'usage.invalidArguments',
      '--tags cannot be combined with --add-tag or --remove-tag.',
      {},
      2,
    );
  if (add.some((tag) => remove.includes(tag)))
    throw new OperationFailure(
      'usage.invalidArguments',
      'A tag cannot be added and removed in the same call.',
      {},
      2,
    );
  let replacement: string[] | undefined;
  if (tagsRaw !== undefined) {
    try {
      const parsed = JSON.parse(tagsRaw) as unknown;
      if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== 'string'))
        throw new Error('invalid tags');
      replacement = [...new Set(parsed as string[])];
    } catch {
      throw new OperationFailure(
        'usage.invalidArguments',
        '--tags must be a JSON array of strings.',
        {},
        2,
      );
    }
  }
  const plugins = await listCollectedPlugins();
  return names.map((name) => {
    const plugin = plugins.find((entry) => entry.name === name);
    if (!plugin)
      throw new OperationFailure(
        'usage.selectionNotFound',
        'The plugin is not collected.',
        { name },
        2,
      );
    let tags = replacement ?? plugin.tags;
    if (add.length || remove.length)
      tags = [...new Set([...tags.filter((tag) => !remove.includes(tag)), ...add])];
    return {
      item: { name, action: 'edit', status: 'planned', tags, ...(note !== undefined ? { note } : {}) },
      execute: async () => {
        await editCollectedPlugin(name, { tags, ...(note !== undefined ? { note } : {}) }, false);
      },
    };
  });
}

async function planUpdate(
  names: string[],
  options: Record<string, string | string[] | boolean>,
  signal: AbortSignal,
  project: string,
): Promise<PlannedWrite[]> {
  const all = boolOption(options, 'all');
  const selected = all ? (await listCollectedPlugins()).map((plugin) => plugin.name) : names;
  if (!selected.length)
    throw new OperationFailure(
      'usage.selectionRequired',
      'Select plugin names or pass --all.',
      {},
      2,
    );
  const ctx = scanContext(process.env.HOME || homedir(), project);
  const plugins = await listCollectedPlugins();
  return selected.map((name) => {
    if (!plugins.some((entry) => entry.name === name))
      throw new OperationFailure(
        'usage.selectionNotFound',
        'The plugin is not collected.',
        { name },
        2,
      );
    return {
      item: { name, action: 'update', status: 'planned' },
      execute: async () => {
        await updateCollectedPlugin(name, ctx, signal, false);
      },
    };
  });
}

export async function executePluginWrite(
  request: PluginWriteRequest,
): Promise<OperationResult> {
  const { command, names, options, signal } = request;
  const dryRun = boolOption(options, 'dry-run');
  await assertReadableCollection();
  if (command === 'plugin.import') {
    return executeWrites(
      await planImport(options, signal, request.project),
      dryRun,
      true,
      command,
      signal,
    );
  }
  if (command === 'plugin.add') {
    return executeWrites(await planAdd(names, options, request.project), dryRun, false, command, signal);
  }
  if (command === 'plugin.uninstall') {
    return executeWrites(
      await planUninstall(names, options, request.project),
      dryRun,
      false,
      command,
      signal,
    );
  }
  if (command === 'plugin.remove') {
    return executeWrites(await planRemove(names, options), dryRun, true, command, signal);
  }
  if (command === 'plugin.edit') {
    return executeWrites(await planEdit(names, options), dryRun, true, command, signal);
  }
  if (command === 'plugin.update') {
    return executeWrites(
      await planUpdate(names, options, signal, request.project),
      dryRun,
      true,
      command,
      signal,
    );
  }
  if (command === 'plugin.tag.rename') {
    const [oldTag, nextTag] = names;
    if (!oldTag || !nextTag)
      throw new OperationFailure(
        'usage.invalidArguments',
        'plugin tag rename requires old and new tag names.',
        {},
        2,
      );
    return executeWrites(
      [
        {
          item: { action: 'tag.rename', from: oldTag, to: nextTag, status: 'planned' },
          execute: async () => {
            const count = await renamePluginTag(oldTag, nextTag, false);
            if (!count)
              throw new OperationFailure(
                'usage.selectionNotFound',
                'The tag was not found.',
                { tag: oldTag },
                2,
              );
          },
        },
      ],
      dryRun,
      true,
      command,
      signal,
    );
  }
  throw new OperationFailure(
    'usage.unknownCommand',
    'Unknown plugin command.',
    { command },
    2,
  );
}

export { operationError, pluginSelectorEntry };
