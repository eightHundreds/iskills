import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { exists } from '../core.js';
import { OperationFailure } from '../operation.js';
import {
  afterPluginInstall,
  beforePluginRemove,
  isPluginAgentId,
  materializePlugin,
  pluginAdapter,
  pluginAgentIds,
  pluginAgentDestination,
  pluginAgentRoot,
  pluginAgentWritable,
  pluginDirectoryExists,
  readInstalledPluginIdentity,
  readPluginLocations,
  removePluginDirectory,
  scanContext,
} from './agents.js';
import {
  codexCacheRoot,
  installCodexPlugin,
  uninstallCodexPlugin,
} from './codex.js';
import { hashPluginTree } from './manifest.js';
import {
  readPluginInstallState,
  recordPluginInstall,
  removePluginInstallRecord,
} from './state.js';
import type {
  CollectedPlugin,
  PluginAddTarget,
  PluginInstallContext,
  PluginInstallRecord,
  PluginLocationEntry,
  PluginScope,
} from './types.js';

export { scanContext };

export async function pluginTargetHash(path: string): Promise<string | undefined> {
  try {
    return await hashPluginTree(path);
  } catch {
    return undefined;
  }
}

export async function pluginInstallIsCurrent(
  plugin: Pick<CollectedPlugin, 'hash'>,
  record: PluginInstallRecord | undefined,
): Promise<boolean> {
  if (!record || record.hash !== plugin.hash || !record.targetHash) return false;
  return (await pluginTargetHash(record.path)) === record.targetHash;
}

function selectorFor(entry: Omit<PluginLocationEntry, 'selector'>): string {
  return `pl1-${Buffer.from(
    JSON.stringify([entry.plugin, entry.agent, entry.scope, entry.path]),
  ).toString('base64url')}`;
}

function publicLocation(
  entry: Omit<PluginLocationEntry, 'selector'>,
  collected: CollectedPlugin[],
): PluginLocationEntry {
  return {
    ...entry,
    selector: selectorFor(entry),
    ...(collected.some((item) => item.name === entry.plugin)
      ? { collected: entry.plugin }
      : {}),
  };
}

async function codexLocations(
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<Array<Omit<PluginLocationEntry, 'selector'>>> {
  if (scope !== 'global') return [];
  const root = codexCacheRoot(ctx);
  if (!(await exists(root))) return [];
  const entries: Array<Omit<PluginLocationEntry, 'selector'>> = [];
  for (const marketplace of await readdir(root, { withFileTypes: true })) {
    if (!marketplace.isDirectory()) continue;
    const marketDir = join(root, marketplace.name);
    for (const plugin of await readdir(marketDir, { withFileTypes: true })) {
      if (!plugin.isDirectory()) continue;
      const pluginDir = join(marketDir, plugin.name);
      const versions = await readdir(pluginDir, { withFileTypes: true });
      for (const version of versions) {
        if (!version.isDirectory()) continue;
        const path = join(pluginDir, version.name);
        const identity = await readInstalledPluginIdentity(path);
        if (!identity) continue;
        entries.push({
          plugin: identity.name,
          agent: 'codex',
          scope: 'global',
          path,
          ...(identity.version ? { version: identity.version } : {}),
        });
      }
    }
  }
  return entries;
}

export async function listPluginLocations(
  scope: PluginScope,
  ctx: PluginInstallContext = scanContext(),
): Promise<PluginLocationEntry[]> {
  const collected = await import('./collection.js').then((module) => module.listCollectedPlugins());
  const entries: PluginLocationEntry[] = [];
  for (const agent of pluginAgentIds()) {
    if (agent === 'codex') {
      entries.push(...(await codexLocations(scope, ctx)).map((entry) => publicLocation(entry, collected)));
      continue;
    }
    const rows = await readPluginLocations(agent, scope, ctx);
    entries.push(
      ...rows.map((row) =>
        publicLocation(
          {
            plugin: row.name,
            agent,
            scope,
            path: row.path,
            ...(row.version ? { version: row.version } : {}),
          },
          collected,
        ),
      ),
    );
  }
  return entries.sort(
    (left, right) =>
      left.agent.localeCompare(right.agent) ||
      left.plugin.localeCompare(right.plugin) ||
      left.path.localeCompare(right.path),
  );
}

export async function readAllPluginLocations(
  ctx: PluginInstallContext = scanContext(),
): Promise<PluginLocationEntry[]> {
  return [
    ...(await listPluginLocations('project', ctx)),
    ...(await listPluginLocations('global', ctx)),
  ];
}

export interface PluginInstallReviewTarget {
  value: string;
  projectPath?: string;
  globalPath?: string;
}

export interface PluginInstallReviewOptions {
  targets: PluginInstallReviewTarget[];
  defaultProjectAgents: string[];
  defaultGlobalAgents: string[];
}

export async function pluginInstallReviewOptions(
  ctx: PluginInstallContext = scanContext(),
): Promise<PluginInstallReviewOptions> {
  const targets: PluginInstallReviewTarget[] = [];
  const defaultProjectAgents: string[] = [];
  const writableGlobal: string[] = [];
  for (const agent of pluginAgentIds()) {
    const projectPath = pluginAgentRoot(agent, 'project', ctx);
    const globalPath = pluginAgentRoot(agent, 'global', ctx);
    const projectWritable = await pluginAgentWritable(agent, 'project', ctx);
    const globalWritable = await pluginAgentWritable(agent, 'global', ctx);
    if (!projectWritable && !globalWritable) continue;
    targets.push({
      value: agent,
      ...(projectWritable && projectPath ? { projectPath } : {}),
      ...(globalWritable && globalPath ? { globalPath } : {}),
    });
    if (projectWritable && projectPath && (await exists(projectPath))) {
      defaultProjectAgents.push(agent);
    }
    if (globalWritable) writableGlobal.push(agent);
  }
  const defaultGlobalAgents = writableGlobal.includes('agents')
    ? ['agents']
    : writableGlobal[0]
      ? [writableGlobal[0]]
      : [];
  return { targets, defaultProjectAgents, defaultGlobalAgents };
}

export function pluginSelectorEntry(
  selector: string,
  entries: PluginLocationEntry[],
): PluginLocationEntry | undefined {
  return entries.find((entry) => entry.selector === selector);
}

export async function selectPluginLocations(
  selectors: string[],
  ctx: PluginInstallContext = scanContext(),
): Promise<PluginLocationEntry[]> {
  const entries = await readAllPluginLocations(ctx);
  const selected: PluginLocationEntry[] = [];
  for (const selector of selectors) {
    const entry = pluginSelectorEntry(selector, entries);
    if (!entry)
      throw new OperationFailure(
        'usage.selectionNotFound',
        'The plugin location was not found.',
        { selector },
        2,
      );
    selected.push(entry);
  }
  return selected;
}

export async function installCollectedPlugin(
  plugin: CollectedPlugin,
  target: PluginAddTarget,
  ctx: PluginInstallContext = scanContext(),
  replace = false,
): Promise<{ status: 'committed' | 'unchanged' | 'conflict'; path: string; sourcePath?: string; reason?: string }> {
  const { agent, scope } = target;
  if (!isPluginAgentId(agent) || !pluginAdapter(agent))
    throw new OperationFailure(
      'usage.unsupportedCapability',
      'The Agent does not support Agent Plugins.',
      { agent },
      2,
    );
  const root = pluginAgentRoot(agent, scope, ctx);
  if (!root)
    throw new OperationFailure(
      'usage.unsupportedCapability',
      'The Agent does not support this plugin scope.',
      { agent, scope },
      2,
    );
  const destination =
    pluginAgentDestination(agent, scope, plugin.name, ctx, plugin.version) ??
    join(root, plugin.name);
  const existing = await readInstalledPluginIdentity(destination);
  const targetExists = await pluginDirectoryExists(destination);
  const state = await readPluginInstallState();
  const record = state.installs.find(
    (entry) =>
      entry.plugin === plugin.name && entry.agent === agent && entry.scope === scope,
  );
  const { readPluginPackage } = await import('./manifest.js');
  const pkg = await readPluginPackage(plugin.path);
  const sharedTarget = agent === 'agents' || agent === 'codex';
  const targetMatches =
    sharedTarget && targetExists
      ? await readPluginPackage(destination)
          .then(
            (targetPkg) =>
              targetPkg.manifest.name === plugin.name && targetPkg.hash === plugin.hash,
          )
          .catch(() => false)
      : false;
  if (
    agent !== 'codex' &&
    existing?.name === plugin.name &&
    (await pluginInstallIsCurrent(plugin, record))
  )
    return { status: 'unchanged', path: record?.path ?? destination, reason: 'same-content' };

  if (agent === 'codex') {
    const sourceMatches = existing?.name === plugin.name && targetMatches;
    if (
      existing?.name === plugin.name &&
      sourceMatches &&
      (await pluginInstallIsCurrent(plugin, record))
    )
      return { status: 'unchanged', path: record?.path ?? destination, reason: 'same-content' };
    if (targetExists && !sourceMatches && !replace)
      return { status: 'conflict', path: destination, reason: 'target-exists' };
    if (!sourceMatches) await materializePlugin('agents', plugin.path, destination, pkg, 'global', ctx);
    const installed = await installCodexPlugin(ctx, plugin.name, pkg);
    const targetHash = await pluginTargetHash(installed.path);
    await recordPluginInstall({
      plugin: plugin.name,
      agent,
      scope,
      path: installed.path,
      hash: plugin.hash,
      ...(targetHash ? { targetHash } : {}),
      sourcePath: destination,
      ...(plugin.version ? { version: plugin.version } : {}),
    });
    return { status: 'committed', path: installed.path, sourcePath: destination };
  }

  if (targetExists && !replace && !targetMatches)
    return { status: 'conflict', path: destination, reason: 'target-exists' };
  if (targetMatches) {
    await afterPluginInstall(agent, destination, pkg, scope, ctx);
    const targetHash = await pluginTargetHash(destination);
    await recordPluginInstall({
      plugin: plugin.name,
      agent,
      scope,
      path: destination,
      hash: plugin.hash,
      ...(targetHash ? { targetHash } : {}),
      ...(plugin.version ? { version: plugin.version } : {}),
    });
    return { status: 'committed', path: destination };
  }
  if (targetExists) {
    if (agent !== 'agents')
      await beforePluginRemove(agent, destination, plugin.name, scope, ctx);
    await removePluginDirectory(destination);
    await removePluginInstallRecord(plugin.name, agent, scope);
  }
  await materializePlugin(agent, plugin.path, destination, pkg, scope, ctx);
  await afterPluginInstall(agent, destination, pkg, scope, ctx);
  const targetHash = await pluginTargetHash(destination);
  await recordPluginInstall({
    plugin: plugin.name,
    agent,
    scope,
    path: destination,
    hash: plugin.hash,
    ...(targetHash ? { targetHash } : {}),
    ...(plugin.version ? { version: plugin.version } : {}),
  });
  return { status: 'committed', path: destination };
}

export async function uninstallPlugin(
  entry: Pick<PluginLocationEntry, 'agent' | 'scope' | 'path' | 'plugin'>,
  ctx: PluginInstallContext = scanContext(),
): Promise<void> {
  const state = await readPluginInstallState();
  const record = state.installs.find(
    (item) =>
      item.plugin === entry.plugin && item.agent === entry.agent && item.scope === entry.scope,
  );
  if (entry.agent === 'codex') {
    await uninstallCodexPlugin(ctx, entry.plugin, entry.path);
    const sourcePath = record?.sourcePath;
    const agentsRecord = state.installs.some(
      (item) =>
        item.plugin === entry.plugin && item.agent === 'agents' && item.scope === entry.scope,
    );
    if (sourcePath && !agentsRecord) await removePluginDirectory(sourcePath);
  } else {
    const keepPath = await beforePluginRemove(
      entry.agent,
      entry.path,
      entry.plugin,
      entry.scope,
      ctx,
    );
    if (!keepPath) await removePluginDirectory(entry.path);
  }
  await removePluginInstallRecord(entry.plugin, entry.agent, entry.scope);
}

export async function stalePluginLocations(
  plugin: CollectedPlugin,
  ctx: PluginInstallContext = scanContext(),
): Promise<PluginLocationEntry[]> {
  const state = await readPluginInstallState();
  const stale: PluginLocationEntry[] = [];
  for (const entry of state.installs.filter((item) => item.plugin === plugin.name)) {
    if (entry.hash !== plugin.hash || !(await pluginInstallIsCurrent(plugin, entry)))
      stale.push({
      plugin: entry.plugin,
      agent: entry.agent,
      scope: entry.scope,
      path: entry.path,
      selector: '',
      ...(entry.version ? { version: entry.version } : {}),
      });
  }
  return stale;
}

export function installRecordKey(record: PluginInstallRecord): string {
  return `${record.plugin}\0${record.agent}\0${record.scope}`;
}
