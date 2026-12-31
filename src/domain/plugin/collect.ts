import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { commitCollection } from '../core.js';
import { pluginDataDir, type PluginAgentId } from './agents.js';
import { readCollectedPlugin } from './collection.js';
import { PLUGIN_MCP_SCHEMA, PLUGIN_SCHEMA, readPluginPackage } from './manifest.js';
import { readPluginInstallState } from './state.js';
import { importCollectedPlugin } from './write.js';
import type {
  ImportPluginOptions,
  PluginInstallContext,
  PluginLocationEntry,
} from './types.js';

const OVERLAY_DIRS = [
  '.claude-plugin',
  '.cursor-plugin',
  '.grok-plugin',
  '.qoder-plugin',
  '.trae-plugin',
  '.zcode-plugin',
] as const;

const MANIFEST_FIELDS = [
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
] as const;

async function readJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function isNativePath(relativePath: string): boolean {
  if (!relativePath) return false;
  const parts = relativePath.split(sep);
  if (parts.includes('.git')) return true;
  if (parts.length === 1 && parts[0] === '.mcp.json') return true;
  if (parts.length === 1 && parts[0] === 'mcp.json') return true;
  return (OVERLAY_DIRS as readonly string[]).includes(parts[0]!);
}

async function copyStandardTree(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  await cp(source, destination, {
    recursive: true,
    force: true,
    errorOnExist: false,
    filter: (path) => !isNativePath(relative(source, path)),
  });
}

async function synthesizeManifest(source: string, destination: string): Promise<void> {
  for (const directory of OVERLAY_DIRS) {
    const raw = await readJson(join(source, directory, 'plugin.json'));
    if (!raw || typeof raw.name !== 'string') continue;
    const manifest: Record<string, unknown> = { $schema: PLUGIN_SCHEMA };
    for (const field of MANIFEST_FIELDS)
      if (raw[field] !== undefined) manifest[field] = raw[field];
    await writeFile(
      join(destination, 'plugin.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
    return;
  }
}

function toPluginToken(value: string, root: string, data: string): string {
  for (const [prefix, token] of [
    [data, '${PLUGIN_DATA}'],
    [root, '${PLUGIN_ROOT}'],
  ] as const) {
    if (value === prefix) return token;
    if (!value.startsWith(`${prefix}${sep}`)) continue;
    return `${token}/${value.slice(prefix.length + 1).split(sep).join('/')}`;
  }
  return value;
}

function standardCommand(value: string, root: string, data: string): string {
  const token = toPluginToken(value, root, data);
  if (token === '${PLUGIN_ROOT}') return './';
  if (token.startsWith('${PLUGIN_ROOT}/')) return `./${token.slice('${PLUGIN_ROOT}/'.length)}`;
  return token;
}

function denormalizeServer(
  raw: Record<string, unknown>,
  root: string,
  data: string,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...raw };
  if (output.type === 'http') output.type = 'streamable-http';
  if (typeof output.command === 'string')
    output.command = standardCommand(output.command, root, data);
  if (Array.isArray(output.args))
    output.args = output.args.map((arg) =>
      typeof arg === 'string' ? toPluginToken(arg, root, data) : arg,
    );
  if (output.env && typeof output.env === 'object' && !Array.isArray(output.env)) {
    output.env = Object.fromEntries(
      Object.entries(output.env as Record<string, unknown>).map(([key, value]) => [
        key,
        typeof value === 'string' ? toPluginToken(value, root, data) : value,
      ]),
    );
  }
  if (typeof output.cwd === 'string')
    output.cwd = toPluginToken(output.cwd, root, data);
  return output;
}

async function rebuildMcp(
  source: string,
  destination: string,
  entry: Pick<PluginLocationEntry, 'agent' | 'scope' | 'path' | 'plugin'>,
  ctx: PluginInstallContext,
): Promise<void> {
  const standardPath = join(source, 'mcp.json');
  const standard = await readJson(standardPath);
  if (standard?.$schema === PLUGIN_MCP_SCHEMA) {
    await cp(standardPath, join(destination, 'mcp.json'));
    return;
  }
  const native = (await readJson(join(source, '.mcp.json'))) ?? standard;
  const servers = native?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return;
  if (!Object.keys(servers).length) return;
  const data = pluginDataDir(entry.agent as PluginAgentId, entry.scope, entry.plugin, ctx);
  const mcpServers: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(servers)) {
    mcpServers[name] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? denormalizeServer(value as Record<string, unknown>, entry.path, data)
        : value;
  }
  await writeFile(
    join(destination, 'mcp.json'),
    `${JSON.stringify({ $schema: PLUGIN_MCP_SCHEMA, mcpServers }, null, 2)}\n`,
    'utf8',
  );
}

/** Rebuild a standard package from an Agent's installed copy and collect it. */
export async function collectInstalledPlugin(
  entry: Pick<PluginLocationEntry, 'plugin' | 'agent' | 'scope' | 'path'>,
  ctx: PluginInstallContext,
  options: ImportPluginOptions = {},
  commit = true,
): Promise<{
  status: 'imported' | 'unchanged';
  name: string;
  version?: string;
  warnings: string[];
}> {
  const installs = await readPluginInstallState();
  const record = installs.installs.find(
    (item) =>
      item.plugin === entry.plugin && item.agent === entry.agent && item.scope === entry.scope,
  );
  const existing = await readCollectedPlugin(entry.plugin).catch(() => undefined);
  if (existing && record?.hash === existing.hash)
    return {
      status: 'unchanged',
      name: existing.name,
      ...(existing.version ? { version: existing.version } : {}),
      warnings: [],
    };

  const temporary = await mkdtemp(join(tmpdir(), 'iskills-plugin-collect-'));
  const packagePath = join(temporary, 'package');
  try {
    const source = await realpath(entry.path).catch(() => entry.path);
    await copyStandardTree(source, packagePath);
    if (!(await readJson(join(packagePath, 'plugin.json'))))
      await synthesizeManifest(source, packagePath);
    await rebuildMcp(source, packagePath, entry, ctx);
    const pkg = await readPluginPackage(packagePath);
    if (existing && existing.hash === pkg.hash)
      return {
        status: 'unchanged',
        name: existing.name,
        ...(existing.version ? { version: existing.version } : {}),
        warnings: pkg.warnings,
      };
    const status = await importCollectedPlugin(pkg, { type: 'unknown' }, options);
    if (status === 'imported' && commit)
      await commitCollection(`plugin: collect ${pkg.manifest.name}`);
    return {
      status,
      name: pkg.manifest.name,
      ...(pkg.manifest.version ? { version: pkg.manifest.version } : {}),
      warnings: pkg.warnings,
    };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
