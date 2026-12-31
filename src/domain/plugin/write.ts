import { cp, mkdir, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  commitCollection,
  exists,
  normalizeGitRepositoryIdentity,
} from '../core.js';
import { cloneGitSource } from '../git.js';
import { OperationFailure } from '../operation.js';
import {
  assertPluginName,
  deletePluginCollectionEntry,
  ensurePluginCollection,
  listCollectedPlugins,
  pluginCollectionDir,
  pluginCollectionPath,
  readCollectedPlugin,
  readPluginMetadata,
  writePluginMetadata,
} from './collection.js';
import { readPluginPackage } from './manifest.js';
import { installCollectedPlugin, pluginInstallIsCurrent } from './install.js';
import { readInstallsForPlugin } from './state.js';
import type {
  CollectedPlugin,
  ImportPluginOptions,
  PluginInstallContext,
  PluginPackage,
  PluginSource,
} from './types.js';

async function copyPackageIntoCollection(source: string, name: string): Promise<void> {
  await ensurePluginCollection();
  const destination = pluginCollectionPath(name);
  const stagingRoot = await mkdtemp(join(pluginCollectionDir(), '.stage-'));
  const staging = join(stagingRoot, 'package');
  const backup = `${destination}.${process.pid}.bak`;
  try {
    await cp(source, staging, {
      recursive: true,
      force: true,
      errorOnExist: false,
      filter: (path) => basename(path) !== '.git',
    });
    const hadDestination = await exists(destination);
    if (hadDestination) await rename(destination, backup);
    try {
      await rename(staging, destination);
    } catch (error) {
      if (hadDestination) await rename(backup, destination).catch(() => undefined);
      throw error;
    }
    if (hadDestination) await rm(backup, { recursive: true, force: true });
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

async function sameSource(current: PluginSource, incoming: PluginSource): Promise<boolean | undefined> {
  if (current.type !== incoming.type) return false;
  if (current.type === 'git') {
    if (!current.url || !incoming.url) return undefined;
    return (
      normalizeGitRepositoryIdentity(current.url) ===
        normalizeGitRepositoryIdentity(incoming.url) &&
      (current.path ?? '.') === (incoming.path ?? '.')
    );
  }
  if (current.type === 'local') {
    if (!current.path || !incoming.path) return undefined;
    try {
      return (await realpath(current.path)) === (await realpath(incoming.path));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function importCollectedPlugin(
  pkg: PluginPackage,
  source: PluginSource,
  options: ImportPluginOptions = {},
): Promise<'imported' | 'unchanged'> {
  await ensurePluginCollection();
  const name = assertPluginName(pkg.manifest.name);
  const existing = await readCollectedPlugin(name).catch(() => undefined);
  if (existing) {
    const same = await sameSource(existing.source, source);
    if (same !== true && !options.allowReplace)
      throw new OperationFailure(
        'conflict.sameName',
        'A plugin with the same name exists from a different source.',
        { name, requiredFlags: ['--replace'] },
        3,
        'after-fix',
      );
    if (same === true && existing.hash === pkg.hash) return 'unchanged';
  }

  await copyPackageIntoCollection(pkg.path, name);
  await writePluginMetadata({
    name,
    description: pkg.manifest.description ?? '',
    tags: options.tags ?? existing?.tags ?? [],
    note: existing?.note ?? '',
    source,
  });
  return 'imported';
}

export async function importLocalPlugin(
  sourcePath: string,
  options: ImportPluginOptions = {},
  commit = true,
): Promise<{
  status: 'imported' | 'unchanged';
  name: string;
  version?: string;
  warnings: string[];
}> {
  const path = resolve(sourcePath);
  const pkg = await readPluginPackage(path);
  let source: PluginSource = { type: 'local', path };
  try {
    source = { type: 'local', path: await realpath(path) };
  } catch {
    /* keep the resolved path */
  }
  const result = await importCollectedPlugin(pkg, source, options);
  if (result === 'imported' && commit)
    await commitCollection(`plugin: import ${pkg.manifest.name}`);
  return {
    status: result,
    name: pkg.manifest.name,
    ...(pkg.manifest.version ? { version: pkg.manifest.version } : {}),
    warnings: pkg.warnings,
  };
}

export async function importGitPlugin(
  git: string,
  sourcePath = '.',
  options: ImportPluginOptions = {},
  commit = true,
): Promise<{
  status: 'imported' | 'unchanged';
  name: string;
  version?: string;
  warnings: string[];
}> {
  const clone = await cloneGitSource(git);
  try {
    const root = join(clone.repository, sourcePath);
    const pkg = await readPluginPackage(root);
    const source: PluginSource = {
      type: 'git',
      url: clone.source.url,
      ...(clone.source.ref ? { ref: clone.source.ref } : {}),
      ...(clone.source.refType ? { refType: clone.source.refType } : {}),
      ...(clone.source.commit ? { commit: clone.source.commit } : {}),
      path: sourcePath,
    };
    const result = await importCollectedPlugin(pkg, source, options);
    if (result === 'imported' && commit)
      await commitCollection(`plugin: import ${pkg.manifest.name}`);
    return {
      status: result,
      name: pkg.manifest.name,
      ...(pkg.manifest.version ? { version: pkg.manifest.version } : {}),
      warnings: pkg.warnings,
    };
  } finally {
    await rm(clone.temporary, { recursive: true, force: true });
  }
}

export async function updateCollectedPlugin(
  name: string,
  ctx: PluginInstallContext,
  signal?: AbortSignal,
  commit = true,
): Promise<'updated' | 'unchanged'> {
  const current = await readCollectedPlugin(name);
  if (!current)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The plugin is not collected.',
      { name },
      2,
    );

  let sourceTree: string;
  let cleanup: string | undefined;
  let source = current.source;
  if (current.source.type === 'git' && current.source.url) {
    const clone = await cloneGitSource(current.source.url);
    cleanup = clone.temporary;
    sourceTree = join(clone.repository, current.source.path ?? '.');
    source = {
      ...current.source,
      ...(clone.source.ref ? { ref: clone.source.ref } : {}),
      ...(clone.source.refType ? { refType: clone.source.refType } : {}),
      ...(clone.source.commit ? { commit: clone.source.commit } : {}),
    };
  } else if (current.source.type === 'local' && current.source.path) {
    sourceTree = current.source.path;
    if (!(await exists(sourceTree)))
      throw new OperationFailure(
        'execution.readFailed',
        'The local plugin source is missing.',
        { name, path: sourceTree },
        1,
      );
  } else {
    throw new OperationFailure(
      'usage.unsupportedCapability',
      'The plugin has no updatable source.',
      { name },
      2,
    );
  }

  try {
    if (signal?.aborted)
      throw new OperationFailure(
        'execution.interrupted',
        'The operation was interrupted.',
        {},
        130,
        'inspect-state',
      );
    const pkg = await readPluginPackage(sourceTree);
    if (pkg.manifest.name !== name)
      throw new OperationFailure(
        'execution.readFailed',
        'The plugin source no longer has the collected name.',
        { name, sourceName: pkg.manifest.name },
        1,
      );
    const collectionChanged = !(
      pkg.hash === current.hash && sameSourceValue(source, current.source)
    );
    if (collectionChanged) {
      await copyPackageIntoCollection(sourceTree, name);
      const metadata = await readPluginMetadata(name);
      await writePluginMetadata({
        ...metadata,
        description: pkg.manifest.description ?? metadata.description,
        source,
      });
      if (commit) await commitCollection(`plugin: update ${name}`);
    }
    const updated = collectionChanged ? await readCollectedPlugin(name) : current;
    const installs = await readInstallsForPlugin(name);
    if (!updated) return 'unchanged';
    let refreshed = false;
    for (const record of installs) {
      if (!collectionChanged && (await pluginInstallIsCurrent(updated, record))) continue;
      await installCollectedPlugin(
        updated,
        { agent: record.agent, scope: record.scope },
        ctx,
        true,
      );
      refreshed = true;
    }
    return collectionChanged || refreshed ? 'updated' : 'unchanged';
  } finally {
    if (cleanup) await rm(cleanup, { recursive: true, force: true });
  }
}

function sameSourceValue(left: PluginSource, right: PluginSource): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function removeCollectedPlugin(name: string, commit = true): Promise<void> {
  const plugin = await readCollectedPlugin(name);
  if (!plugin)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The plugin is not collected.',
      { name },
      2,
    );
  await deletePluginCollectionEntry(name);
  if (commit) await commitCollection(`plugin: remove ${name}`);
}

export async function editCollectedPlugin(
  name: string,
  patch: { tags?: string[]; note?: string },
  commit = true,
): Promise<void> {
  const plugin = await readCollectedPlugin(name);
  if (!plugin)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The plugin is not collected.',
      { name },
      2,
    );
  await writePluginMetadata({
    name: plugin.name,
    description: plugin.description,
    tags: patch.tags ?? plugin.tags,
    note: patch.note ?? plugin.note,
    source: plugin.source,
  });
  if (commit) await commitCollection(`plugin: edit ${name}`);
}

export async function renamePluginTag(
  oldTag: string,
  nextTag: string,
  commit = true,
): Promise<number> {
  const plugins = await listCollectedPlugins();
  let changed = 0;
  for (const plugin of plugins) {
    if (!plugin.tags.includes(oldTag)) continue;
    const tags = [...new Set(plugin.tags.map((tag) => (tag === oldTag ? nextTag : tag)))];
    await writePluginMetadata({
      name: plugin.name,
      description: plugin.description,
      tags,
      note: plugin.note,
      source: plugin.source,
    });
    changed += 1;
  }
  if (changed && commit) await commitCollection(`plugin: rename tag ${oldTag} to ${nextTag}`);
  return changed;
}

export async function readPluginComponents(name: string): Promise<{
  plugin: CollectedPlugin;
  skills: Array<{ name: string; description: string; path: string }>;
  mcps: Array<{ name: string; type: string; command?: string; url?: string }>;
}> {
  const plugin = await readCollectedPlugin(name);
  if (!plugin)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The plugin is not collected.',
      { name },
      2,
    );
  const pkg = await readPluginPackage(plugin.path);
  return {
    plugin,
    skills: pkg.skills,
    mcps: pkg.mcps,
  };
}

export async function pluginCollectionNames(): Promise<string[]> {
  return (await listCollectedPlugins()).map((plugin) => plugin.name);
}

export async function ensurePluginDirs(): Promise<void> {
  await mkdir(pluginCollectionDir(), { recursive: true });
  const entries = await readdir(pluginCollectionDir()).catch(() => []);
  for (const entry of entries) {
    if (entry.startsWith('.stage-')) {
      await rm(join(pluginCollectionDir(), entry), { recursive: true, force: true });
    }
  }
}
