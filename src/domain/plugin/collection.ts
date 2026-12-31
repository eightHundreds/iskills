import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { collectionPaths, ensureCollection, exists } from '../core.js';
import { OperationFailure } from '../operation.js';
import { readJson, writeJson } from '../core.js';
import { operationError } from '../operation.js';
import { readPluginPackage } from './manifest.js';
import type { CollectedPlugin, PluginMetadata, PluginSource } from './types.js';

const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

export function assertPluginName(name: string): string {
  if (name.length < 1 || name.length > 64 || !PLUGIN_NAME.test(name))
    throw new OperationFailure(
      'usage.invalidArguments',
      'The plugin name is invalid.',
      { name },
      2,
      'after-fix',
    );
  return name;
}

export function pluginCollectionDir(): string {
  return join(collectionPaths().root, 'plugins');
}

export function pluginMetadataDir(): string {
  return join(collectionPaths().metadata, 'plugins');
}

export function pluginCollectionPath(name: string): string {
  return join(pluginCollectionDir(), assertPluginName(name));
}

export function pluginMetadataPath(name: string): string {
  return join(pluginMetadataDir(), `${assertPluginName(name)}.json`);
}

export async function ensurePluginCollection(): Promise<void> {
  await ensureCollection();
  await mkdir(pluginCollectionDir(), { recursive: true });
  await mkdir(pluginMetadataDir(), { recursive: true });
}

function normalizeSource(raw: unknown): PluginSource {
  if (!raw || typeof raw !== 'object') return { type: 'unknown' };
  const record = raw as Record<string, unknown>;
  return {
    type: record.type === 'git' || record.type === 'local' ? record.type : 'unknown',
    ...(typeof record.url === 'string' ? { url: record.url } : {}),
    ...(typeof record.ref === 'string' ? { ref: record.ref } : {}),
    ...(record.refType === 'branch' || record.refType === 'tag' || record.refType === 'commit'
      ? { refType: record.refType }
      : {}),
    ...(typeof record.commit === 'string' ? { commit: record.commit } : {}),
    ...(typeof record.path === 'string' ? { path: record.path } : {}),
  };
}

export function pluginMetadataFromRecord(
  raw: Record<string, unknown>,
  fallbackName: string,
): PluginMetadata {
  return {
    name: assertPluginName(typeof raw.name === 'string' ? raw.name : fallbackName),
    description: typeof raw.description === 'string' ? raw.description : '',
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    note: typeof raw.note === 'string' ? raw.note : '',
    source: normalizeSource(raw.source),
  };
}

export async function readPluginMetadata(name: string): Promise<PluginMetadata> {
  return pluginMetadataFromRecord(
    await readJson(pluginMetadataPath(name), {}),
    name,
  );
}

export async function readCollectedPlugins(): Promise<{
  items: CollectedPlugin[];
  issues: Array<{ path: string; error: ReturnType<typeof operationError> }>;
}> {
  const dir = pluginCollectionDir();
  if (!(await exists(dir))) return { items: [], issues: [] };
  const items: CollectedPlugin[] = [];
  const issues: Array<{ path: string; error: ReturnType<typeof operationError> }> = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name.startsWith('.')) continue;
    const name = entry.name;
    try {
      assertPluginName(name);
      const metadata = await readPluginMetadata(name);
      const pkg = await readPluginPackage(pluginCollectionPath(name));
      if (pkg.manifest.name !== name) throw new Error('plugin name mismatch');
      items.push({
        ...metadata,
        name,
        description: pkg.manifest.description ?? metadata.description,
        path: pluginCollectionPath(name),
        ...(pkg.manifest.version ? { version: pkg.manifest.version } : {}),
        skills: pkg.skills.map((skill) => skill.name),
        mcps: pkg.mcps.map((mcp) => mcp.name),
        hash: pkg.hash,
      });
    } catch (error) {
      issues.push({ path: pluginCollectionPath(name), error: operationError(error) });
    }
  }
  return {
    items: items.sort((left, right) => left.name.localeCompare(right.name)),
    issues,
  };
}

export async function listCollectedPlugins(): Promise<CollectedPlugin[]> {
  return (await readCollectedPlugins()).items;
}

export async function readCollectedPlugin(name: string): Promise<CollectedPlugin | undefined> {
  const path = pluginCollectionPath(name);
  if (!(await exists(path))) return undefined;
  const metadata = await readPluginMetadata(name);
  const pkg = await readPluginPackage(path);
  if (pkg.manifest.name !== name)
    throw new OperationFailure(
      'execution.readFailed',
      'The plugin collection entry is invalid.',
      { name, reason: 'name-mismatch' },
      1,
    );
  return {
    ...metadata,
    name,
    description: pkg.manifest.description ?? metadata.description,
    path,
    ...(pkg.manifest.version ? { version: pkg.manifest.version } : {}),
    skills: pkg.skills.map((skill) => skill.name),
    mcps: pkg.mcps.map((mcp) => mcp.name),
    hash: pkg.hash,
  };
}

export async function writePluginMetadata(metadata: PluginMetadata): Promise<void> {
  await mkdir(pluginMetadataDir(), { recursive: true });
  await writeJson(pluginMetadataPath(metadata.name), {
    name: metadata.name,
    description: metadata.description,
    tags: metadata.tags,
    note: metadata.note,
    source: metadata.source,
  });
}

export async function deletePluginCollectionEntry(name: string): Promise<void> {
  await rm(pluginCollectionPath(name), { recursive: true, force: true });
  await rm(pluginMetadataPath(name), { force: true });
}
