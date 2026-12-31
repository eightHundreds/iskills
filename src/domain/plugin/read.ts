import { join } from 'node:path';
import { collectionPaths } from '../core.js';
import {
  readCollectedPlugins,
  readPluginMetadata,
} from './collection.js';
import { readPluginPackage } from './manifest.js';
import {
  pluginInstallIsCurrent,
  listPluginLocations,
  readAllPluginLocations,
  scanContext,
} from './install.js';
import { readInstallsForPlugin } from './state.js';
import type { PluginInstallContext, PluginInstallRecord, PluginScope } from './types.js';

export async function readPlugins(
  ctx: PluginInstallContext = scanContext(),
): Promise<{
  items: Array<Record<string, unknown>>;
  issues: Array<{ path: string; error: ReturnType<typeof import('../operation.js').operationError> }>;
}> {
  const { items, issues } = await readCollectedPlugins();
  const locations = await readAllPluginLocations(ctx);
  return {
    items: items.map((plugin) => ({
      name: plugin.name,
      description: plugin.description,
      version: plugin.version ?? null,
      tags: plugin.tags,
      note: plugin.note,
      source: plugin.source,
      skills: plugin.skills,
      mcps: plugin.mcps,
      locations: locations
        .filter((entry) => entry.plugin === plugin.name)
        .map((entry) => ({
          agent: entry.agent,
          scope: entry.scope,
          path: entry.path,
          ...(entry.version ? { version: entry.version } : {}),
        })),
    })),
    issues,
  };
}

export async function showPlugin(
  name: string,
  ctx: PluginInstallContext = scanContext(),
): Promise<Record<string, unknown>> {
  const metadata = await readPluginMetadata(name);
  const path = join(collectionPaths().root, 'plugins', name);
  const pkg = await readPluginPackage(path);
  const locations = (await readAllPluginLocations(ctx)).filter(
    (entry) => entry.plugin === name,
  );
  const installs = await readInstallsForPlugin(name);
  const stale: PluginInstallRecord[] = [];
  for (const entry of installs) {
    if (entry.hash !== pkg.hash || !(await pluginInstallIsCurrent({ hash: pkg.hash }, entry)))
      stale.push(entry);
  }
  return {
    name,
    description: pkg.manifest.description ?? metadata.description,
    version: pkg.manifest.version ?? null,
    tags: metadata.tags,
    note: metadata.note,
    source: metadata.source,
    manifest: pkg.manifest,
    skills: pkg.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: skill.path,
    })),
    mcps: pkg.mcps.map((mcp) => ({
      name: mcp.name,
      type: mcp.type,
      ...(mcp.command ? { command: mcp.command } : {}),
      ...(mcp.url ? { url: mcp.url } : {}),
      envKeys: mcp.envKeys,
      headerKeys: mcp.headerKeys,
    })),
    warnings: pkg.warnings,
    hash: pkg.hash,
    locations: locations.map((entry) => ({
      selector: entry.selector,
      agent: entry.agent,
      scope: entry.scope,
      path: entry.path,
      ...(entry.version ? { version: entry.version } : {}),
    })),
    staleLocations: stale.map((entry) => ({
      agent: entry.agent,
      scope: entry.scope,
      path: entry.path,
    })),
  };
}

export async function readPluginLocationsForScope(
  scope: PluginScope,
  ctx: PluginInstallContext = scanContext(),
  agents?: string[],
): Promise<Array<Record<string, unknown>>> {
  return (await listPluginLocations(scope, ctx))
    .filter((entry) => !agents?.length || agents.includes(entry.agent))
    .map((entry) => ({
      selector: entry.selector,
      plugin: entry.plugin,
      agent: entry.agent,
      scope: entry.scope,
      path: entry.path,
      ...(entry.version ? { version: entry.version } : {}),
      ...(entry.collected ? { collected: entry.collected } : {}),
    }));
}
