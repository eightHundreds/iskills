import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { exists } from '../core.js';
import { OperationFailure } from '../operation.js';
import { codexMarketplaceHasPlugin } from './codex.js';
import type {
  PluginInstallContext,
  PluginManifest,
  PluginPackage,
  PluginScope,
} from './types.js';

export const PLUGIN_AGENT_IDS = [
  'agents',
  'codex',
  'cursor',
] as const;

export type PluginAgentId = (typeof PLUGIN_AGENT_IDS)[number];

export function isPluginAgentId(name: string): name is PluginAgentId {
  return (PLUGIN_AGENT_IDS as readonly string[]).includes(name);
}

export function pluginAgentIds(): PluginAgentId[] {
  return [...PLUGIN_AGENT_IDS];
}

export function scanContext(home = homedir(), cwd = process.cwd()): PluginInstallContext {
  return { home, cwd };
}

interface PluginAgentAdapter {
  id: PluginAgentId;
  project: boolean;
  root(scope: PluginScope, ctx: PluginInstallContext): string | undefined;
  destination?(
    scope: PluginScope,
    name: string,
    ctx: PluginInstallContext,
    version?: string,
  ): string;
  prepare(
    source: string,
    destination: string,
    pkg: PluginPackage,
    scope: PluginScope,
    ctx: PluginInstallContext,
  ): Promise<void>;
  afterInstall?(
    destination: string,
    pkg: PluginPackage,
    scope: PluginScope,
    ctx: PluginInstallContext,
  ): Promise<void>;
  beforeRemove?(
    path: string,
    name: string,
    scope: PluginScope,
    ctx: PluginInstallContext,
  ): Promise<boolean | void>;
}

async function copyPackage(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  const staging = `${destination}.${process.pid}.stage`;
  await rm(staging, { recursive: true, force: true });
  await cp(source, staging, {
    recursive: true,
    force: true,
    errorOnExist: false,
    filter: (path) => basename(path) !== '.git',
  });
  await rm(destination, { recursive: true, force: true });
  await rename(staging, destination);
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function portableManifest(manifest: PluginManifest): Record<string, unknown> {
  return {
    name: manifest.name,
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(manifest.description ? { description: manifest.description } : {}),
    ...(manifest.author ? { author: manifest.author } : {}),
    ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
    ...(manifest.repository ? { repository: manifest.repository } : {}),
    ...(manifest.license ? { license: manifest.license } : {}),
    ...(manifest.keywords ? { keywords: manifest.keywords } : {}),
  };
}

async function overlayManifest(
  destination: string,
  directory: string,
  pkg: PluginPackage,
  options: { skills?: boolean; mcpServers?: string } = {},
): Promise<void> {
  const manifest = portableManifest(pkg.manifest);
  if (options.skills && pkg.skills.length) manifest.skills = './skills/';
  if (options.mcpServers && pkg.mcps.length) manifest.mcpServers = options.mcpServers;
  await writeJson(join(destination, directory, 'plugin.json'), manifest);
}

export function pluginDataDir(
  agent: PluginAgentId,
  scope: PluginScope,
  name: string,
  ctx: PluginInstallContext,
): string {
  const base = scope === 'global' ? ctx.home : ctx.cwd;
  const root = agent === 'agents' || agent === 'codex' ? '.agents' : `.${agent}`;
  return join(base, root, 'plugin-data', name);
}

function expandPath(value: string, root: string, data: string): string {
  return value
    .replaceAll('${PLUGIN_ROOT}', root)
    .replaceAll('${PLUGIN_DATA}', data);
}

function nativeServerObject(
  raw: Record<string, unknown>,
  root: string,
  data: string,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...raw };
  if (output.type === 'streamable-http') output.type = 'http';
  if (typeof output.command === 'string' && output.command.startsWith('./'))
    output.command = join(root, output.command.slice(2));
  if (Array.isArray(output.args))
    output.args = output.args.map((arg) =>
      typeof arg === 'string' ? expandPath(arg, root, data) : arg,
    );
  if (output.env && typeof output.env === 'object' && !Array.isArray(output.env)) {
    output.env = Object.fromEntries(
      Object.entries(output.env as Record<string, unknown>).map(([key, value]) => [
        key,
        typeof value === 'string' ? expandPath(value, root, data) : value,
      ]),
    );
  }
  if (typeof output.cwd === 'string') {
    const expanded = expandPath(output.cwd, root, data);
    output.cwd = expanded.startsWith('./') ? join(root, expanded.slice(2)) : expanded;
  }
  return output;
}

async function readMcpServers(
  source: string,
): Promise<Record<string, Record<string, unknown>> | undefined> {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(await readFile(join(source, 'mcp.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const servers = doc.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return undefined;
  return servers as Record<string, Record<string, unknown>>;
}

async function writeNativeMcp(
  source: string,
  destination: string,
  pkg: PluginPackage,
  agent: PluginAgentId,
  scope: PluginScope,
  ctx: PluginInstallContext,
  filename: string,
): Promise<void> {
  if (!pkg.mcps.length) return;
  const servers = await readMcpServers(source);
  if (!servers) return;
  const data = pluginDataDir(agent, scope, pkg.manifest.name, ctx);
  await mkdir(data, { recursive: true });
  await writeJson(join(destination, filename), {
    mcpServers: Object.fromEntries(
      Object.entries(servers).map(([name, server]) => [
        name,
        nativeServerObject(server, destination, data),
      ]),
    ),
  });
}

const adapters: PluginAgentAdapter[] = [
  {
    id: 'agents',
    project: true,
    root(scope, ctx) {
      return join(scope === 'global' ? ctx.home : ctx.cwd, '.agents/plugins');
    },
    async prepare(source, destination) {
      await copyPackage(source, destination);
    },
    async beforeRemove(_path, name, scope, ctx) {
      if (scope === 'global' && (await codexMarketplaceHasPlugin(ctx, name)))
        throw new OperationFailure(
          'conflict.sharedTarget',
          'Uninstall the Codex plugin before removing the shared Agent Plugin.',
          { name, agent: 'codex' },
          3,
          'after-fix',
        );
    },
  },
  {
    id: 'codex',
    project: false,
    root(scope, ctx) {
      return scope === 'global' ? join(ctx.home, '.agents/plugins') : undefined;
    },
    async prepare(source, destination) {
      await copyPackage(source, destination);
    },
  },
  {
    id: 'cursor',
    project: false,
    root(scope, ctx) {
      return scope === 'global' ? join(ctx.home, '.cursor/plugins/local') : undefined;
    },
    async prepare(source, destination, pkg, scope, ctx) {
      await copyPackage(source, destination);
      await writeNativeMcp(source, destination, pkg, 'cursor', scope, ctx, 'mcp.json');
      await overlayManifest(destination, '.cursor-plugin', pkg, {
        skills: true,
        mcpServers: './mcp.json',
      });
    },
  },
];

const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));

export function pluginAdapter(agent: string): PluginAgentAdapter | undefined {
  return byId.get(agent as PluginAgentId);
}

export function pluginAgentRoot(
  agent: string,
  scope: PluginScope,
  ctx: PluginInstallContext,
): string | undefined {
  return pluginAdapter(agent)?.root(scope, ctx);
}

export function pluginAgentDestination(
  agent: string,
  scope: PluginScope,
  name: string,
  ctx: PluginInstallContext,
  version?: string,
): string | undefined {
  const adapter = pluginAdapter(agent);
  if (!adapter) return undefined;
  if (adapter.destination) return adapter.destination(scope, name, ctx, version);
  const root = adapter.root(scope, ctx);
  return root ? join(root, name) : undefined;
}

export async function pluginAgentWritable(
  agent: string,
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<boolean> {
  const adapter = pluginAdapter(agent);
  const root = adapter?.root(scope, ctx);
  if (!adapter || !root) return false;
  if (adapter.id === 'agents') return true;
  if (await exists(root)) return true;
  const toolRoot =
    agent === 'codex'
      ? join(ctx.home, '.codex')
      : agent === 'cursor'
        ? join(ctx.home, '.cursor')
        : undefined;
  return toolRoot ? exists(toolRoot) : false;
}

export async function materializePlugin(
  agent: string,
  source: string,
  destination: string,
  pkg: PluginPackage,
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<void> {
  const adapter = pluginAdapter(agent);
  if (!adapter)
    throw new OperationFailure(
      'usage.unsupportedCapability',
      'The Agent does not support Agent Plugins.',
      { agent },
      2,
    );
  await adapter.prepare(source, destination, pkg, scope, ctx);
}

export async function afterPluginInstall(
  agent: string,
  destination: string,
  pkg: PluginPackage,
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<void> {
  const adapter = pluginAdapter(agent);
  await adapter?.afterInstall?.(destination, pkg, scope, ctx);
}

export async function beforePluginRemove(
  agent: string,
  path: string,
  name: string,
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<boolean> {
  const adapter = pluginAdapter(agent);
  return (await adapter?.beforeRemove?.(path, name, scope, ctx)) ?? false;
}

const OVERLAY_MANIFESTS = [
  'plugin.json',
  '.cursor-plugin/plugin.json',
] as const;

export async function readInstalledPluginIdentity(
  path: string,
): Promise<{ name: string; version?: string } | undefined> {
  for (const relative of OVERLAY_MANIFESTS) {
    try {
      const raw = JSON.parse(await readFile(join(path, relative), 'utf8')) as Record<string, unknown>;
      if (typeof raw.name === 'string')
        return {
          name: raw.name,
          ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
        };
    } catch {
      /* try the next compatible manifest */
    }
  }
  return undefined;
}

export async function readPluginLocations(
  agent: PluginAgentId,
  scope: PluginScope,
  ctx: PluginInstallContext,
): Promise<Array<{ name: string; path: string; version?: string }>> {
  const adapter = pluginAdapter(agent);
  const root = adapter?.root(scope, ctx);
  if (!root || !(await exists(root))) return [];
  const entries: Array<{ name: string; path: string; version?: string }> = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const path = join(root, entry.name);
    const identity = await readInstalledPluginIdentity(path);
    if (identity) entries.push({ ...identity, path });
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

export async function removePluginDirectory(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export async function pluginDirectoryExists(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory() || (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}
