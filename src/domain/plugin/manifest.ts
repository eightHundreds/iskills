import { createHash } from 'node:crypto';
import {
  lstat,
  readFile,
  readdir,
  readlink,
  realpath,
  stat,
} from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { readSkill, validateSkillTree } from '../core.js';
import { OperationFailure } from '../operation.js';
import type {
  PluginManifest,
  PluginManifestAuthor,
  PluginMcpComponent,
  PluginPackage,
  PluginSkillComponent,
} from './types.js';

export const PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const PLUGIN_MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';

const MANIFEST_FIELDS = new Set([
  '$schema',
  'name',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'extensions',
]);

const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function invalid(path: string, reason: string, details: Record<string, unknown> = {}): never {
  throw new OperationFailure(
    'source.invalidPlugin',
    'The plugin package is invalid.',
    { path, reason, ...details },
    1,
    'after-fix',
  );
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) return undefined;
  return value as string[];
}

function optionalString(
  input: Record<string, unknown>,
  field: string,
  path: string,
): string | undefined {
  const value = input[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') invalid(path, `manifest-${field}-type`);
  return value;
}

function normalizeAuthor(value: unknown, path: string): PluginManifestAuthor | undefined {
  if (value === undefined) return undefined;
  const author = asObject(value);
  if (!author) invalid(path, 'manifest-author-type');
  const out: PluginManifestAuthor = {};
  for (const [key, field] of Object.entries(author)) {
    if (!['name', 'email', 'url'].includes(key) || typeof field !== 'string')
      invalid(path, 'manifest-author-field', { field: key });
    out[key as keyof PluginManifestAuthor] = field;
  }
  return out;
}

function normalizeExtensions(
  value: unknown,
  path: string,
): Record<string, Record<string, unknown>> | undefined {
  if (value === undefined) return undefined;
  const extensions = asObject(value);
  if (!extensions) return undefined;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [namespace, raw] of Object.entries(extensions)) {
    const record = asObject(raw);
    if (!record) invalid(path, 'manifest-extension-type', { namespace });
    out[namespace] = record;
  }
  return out;
}

export async function readPluginManifest(root: string): Promise<{
  manifest: PluginManifest;
  warnings: string[];
}> {
  const path = join(root, 'plugin.json');
  await containedPath(root, path, path);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      invalid(path, 'manifest-missing');
    invalid(path, 'manifest-json');
  }
  const input = asObject(raw);
  if (!input) invalid(path, 'manifest-object');

  const warnings: string[] = [];
  for (const field of Object.keys(input)) {
    if (!MANIFEST_FIELDS.has(field)) warnings.push(`manifest-unknown-field:${field}`);
  }

  const schema = input.$schema;
  if (typeof schema !== 'string' || schema !== PLUGIN_SCHEMA)
    invalid(path, 'manifest-schema', { schema: typeof schema === 'string' ? schema : null });
  const name = input.name;
  if (
    typeof name !== 'string' ||
    name.length < 1 ||
    name.length > 64 ||
    !PLUGIN_NAME.test(name)
  )
    invalid(path, 'manifest-name', { name: typeof name === 'string' ? name : null });

  const version = optionalString(input, 'version', path);
  const description = optionalString(input, 'description', path);
  const homepage = optionalString(input, 'homepage', path);
  const repository = optionalString(input, 'repository', path);
  const license = optionalString(input, 'license', path);
  const keywords =
    input.keywords === undefined
      ? undefined
      : stringArray(input.keywords) ?? invalid(path, 'manifest-keywords-type');
  const author = normalizeAuthor(input.author, path);
  const extensions = normalizeExtensions(input.extensions, path);

  return {
    manifest: {
      schema,
      name,
      ...(version !== undefined ? { version } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(author ? { author } : {}),
      ...(homepage !== undefined ? { homepage } : {}),
      ...(repository !== undefined ? { repository } : {}),
      ...(license !== undefined ? { license } : {}),
      ...(keywords ? { keywords } : {}),
      ...(extensions ? { extensions } : {}),
    },
    warnings,
  };
}

async function containedPath(root: string, candidate: string, raw: string): Promise<void> {
  const lexicalRoot = resolve(root);
  const lexicalCandidate = resolve(candidate);
  if (
    lexicalCandidate !== lexicalRoot &&
    !lexicalCandidate.startsWith(`${lexicalRoot}${sep}`)
  )
    invalid(raw, 'path-escapes-plugin');
  let resolvedCandidate: string;
  try {
    resolvedCandidate = await realpath(candidate);
  } catch {
    return;
  }
  const resolvedRoot = await realpath(root).catch(() => lexicalRoot);
  if (resolvedCandidate !== resolvedRoot && !resolvedCandidate.startsWith(`${resolvedRoot}${sep}`))
    invalid(raw, 'path-escapes-plugin');
}

async function discoverSkills(root: string, warnings: string[]): Promise<PluginSkillComponent[]> {
  const skillsRoot = join(root, 'skills');
  let stats;
  try {
    stats = await lstat(skillsRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!stats.isDirectory() && !stats.isSymbolicLink()) {
    warnings.push('skills-not-directory');
    return [];
  }
  try {
    await containedPath(root, skillsRoot, skillsRoot);
  } catch {
    warnings.push('skills-path-escapes');
    return [];
  }
  const skills: PluginSkillComponent[] = [];
  for (const entry of await readdir(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const path = join(skillsRoot, entry.name);
    try {
      const skillFile = await lstat(join(path, 'SKILL.md'));
      if (!skillFile.isFile()) continue;
      try {
        await containedPath(root, path, path);
      } catch {
        warnings.push(`skill-path-escapes:${entry.name}`);
        continue;
      }
      const skill = await readSkill(path);
      skills.push({ name: skill.name, description: skill.description, path });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      if (error instanceof OperationFailure) throw error;
      warnings.push(`skill-invalid:${entry.name}`);
    }
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function validUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === 'http:') {
    const loopback =
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '[::1]' ||
      /^127\./.test(url.hostname);
    if (!loopback) return false;
  }
  return true;
}

function optionalStringField(
  input: Record<string, unknown>,
  field: string,
  path: string,
): string | undefined {
  const value = input[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') invalid(path, `mcp-${field}-type`);
  return value;
}

function stringRecord(value: unknown, path: string, field: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  const record = asObject(value);
  if (!record || Object.values(record).some((entry) => typeof entry !== 'string'))
    invalid(path, `mcp-${field}-type`);
  return record as Record<string, string>;
}

function pluginRelativeCwd(raw: string): boolean {
  return (
    raw === '${PLUGIN_ROOT}' ||
    raw === '${PLUGIN_DATA}' ||
    raw.startsWith('${PLUGIN_ROOT}/') ||
    raw.startsWith('${PLUGIN_DATA}/') ||
    raw.startsWith('./')
  );
}

function pathEscapesPlugin(raw: string): boolean {
  const normalized = raw.replace(/\\/g, '/');
  const relative = normalized.startsWith('./')
    ? normalized.slice(2)
    : normalized.startsWith('${PLUGIN_ROOT}/')
      ? normalized.slice('${PLUGIN_ROOT}/'.length)
      : normalized.startsWith('${PLUGIN_DATA}/')
        ? normalized.slice('${PLUGIN_DATA}/'.length)
        : undefined;
  return relative !== undefined && relative.split('/').some((part) => part === '..');
}

function validateStdioServer(
  name: string,
  raw: Record<string, unknown>,
  path: string,
): PluginMcpComponent {
  const allowed = new Set(['type', 'command', 'args', 'env', 'cwd']);
  for (const field of Object.keys(raw))
    if (!allowed.has(field)) invalid(path, 'mcp-server-field', { server: name, field });
  if (typeof raw.command !== 'string' || !raw.command)
    invalid(path, 'mcp-command-type', { server: name });
  if (
    !raw.command.startsWith('./') &&
    (raw.command.includes('/') || raw.command.includes('\\') || raw.command.includes('${'))
  )
    invalid(path, 'mcp-command-token', { server: name });
  if (pathEscapesPlugin(raw.command))
    invalid(path, 'path-escapes-plugin', { server: name });
  const args =
    raw.args === undefined ? [] : stringArray(raw.args) ?? invalid(path, 'mcp-args-type', { server: name });
  const env = stringRecord(raw.env, path, 'env');
  if (env && (Object.hasOwn(env, 'PLUGIN_ROOT') || Object.hasOwn(env, 'PLUGIN_DATA')))
    invalid(path, 'mcp-env-reserved', { server: name });
  const cwd = optionalStringField(raw, 'cwd', path);
  if (cwd !== undefined && !pluginRelativeCwd(cwd))
    invalid(path, 'mcp-cwd-form', { server: name });
  if (cwd !== undefined && pathEscapesPlugin(cwd))
    invalid(path, 'path-escapes-plugin', { server: name });
  return {
    name,
    type: 'stdio',
    command: raw.command,
    envKeys: Object.keys(env ?? {}),
    headerKeys: [],
  };
}

function validateRemoteServer(
  name: string,
  raw: Record<string, unknown>,
  path: string,
): PluginMcpComponent {
  const type = raw.type;
  if (type !== 'streamable-http' && type !== 'sse')
    invalid(path, 'mcp-transport', { server: name, type: typeof type === 'string' ? type : null });
  const allowed = new Set(['type', 'url', 'headers']);
  for (const field of Object.keys(raw))
    if (!allowed.has(field)) invalid(path, 'mcp-server-field', { server: name, field });
  if (typeof raw.url !== 'string' || !validUrl(raw.url))
    invalid(path, 'mcp-url', { server: name });
  const headers = stringRecord(raw.headers, path, 'headers');
  const seenHeaders = new Set<string>();
  for (const [header, value] of Object.entries(headers ?? {})) {
    if (!HEADER_NAME.test(header)) invalid(path, 'mcp-header-name', { server: name, header });
    const normalized = header.toLowerCase();
    if (seenHeaders.has(normalized)) invalid(path, 'mcp-header-duplicate', { server: name, header });
    seenHeaders.add(normalized);
    if (/[\r\n]/.test(value)) invalid(path, 'mcp-header-value', { server: name, header });
  }
  return {
    name,
    type,
    url: raw.url,
    envKeys: [],
    headerKeys: Object.keys(headers ?? {}),
  };
}

async function discoverMcps(
  root: string,
  schema: string,
  warnings: string[],
): Promise<PluginMcpComponent[]> {
  const path = join(root, 'mcp.json');
  let stats;
  try {
    stats = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  try {
    await containedPath(root, path, path);
  } catch {
    warnings.push('mcp-path-escapes');
    return [];
  }
  if (stats.isSymbolicLink()) {
    try {
      stats = await stat(path);
    } catch {
      warnings.push('mcp-not-file');
      return [];
    }
  }
  if (!stats.isFile()) {
    warnings.push('mcp-not-file');
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    warnings.push('mcp-json');
    return [];
  }
  const input = asObject(raw);
  if (!input) {
    warnings.push('mcp-object');
    return [];
  }
  for (const field of Object.keys(input))
    if (field !== '$schema' && field !== 'mcpServers') {
      warnings.push(`mcp-unknown-field:${field}`);
      return [];
    }
  if (input.$schema !== schema) {
    warnings.push('mcp-schema');
    return [];
  }
  const servers = asObject(input.mcpServers);
  if (!servers) {
    warnings.push('mcp-servers-type');
    return [];
  }
  const components: PluginMcpComponent[] = [];
  for (const [name, value] of Object.entries(servers)) {
    try {
      const server = asObject(value);
      if (!server) invalid(path, 'mcp-server-object', { server: name });
      const type = server.type;
      components.push(
        type === 'stdio'
          ? validateStdioServer(name, server, path)
          : validateRemoteServer(name, server, path),
      );
    } catch {
      warnings.push(`mcp-server-invalid:${name}`);
    }
  }
  return components.sort((a, b) => a.name.localeCompare(b.name));
}

export async function hashPluginTree(root: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const path = join(directory, entry.name);
      const rel = relative(root, path).split(sep).join('/');
      if (entry.isSymbolicLink()) {
        hash.update(`L\0${rel}\0`);
        hash.update(await readlink(path));
        hash.update('\0');
      } else if (entry.isDirectory()) {
        hash.update(`D\0${rel}\0`);
        await walk(path);
      } else if (entry.isFile()) {
        hash.update(`F\0${rel}\0`);
        hash.update(await readFile(path));
        hash.update('\0');
      }
    }
  };
  await walk(root);
  return hash.digest('hex');
}

export async function readPluginPackage(root: string): Promise<PluginPackage> {
  const path = resolve(root);
  let stats;
  try {
    stats = await lstat(path);
  } catch {
    invalid(path, 'directory-missing');
  }
  if (!stats.isDirectory()) invalid(path, 'directory-missing');
  await validateSkillTree(path);
  const { manifest, warnings: manifestWarnings } = await readPluginManifest(path);
  const warnings = [...manifestWarnings];
  const skills = await discoverSkills(path, warnings);
  const mcps = await discoverMcps(path, PLUGIN_MCP_SCHEMA, warnings);
  return {
    path,
    manifest,
    skills,
    mcps,
    hash: await hashPluginTree(path),
    warnings,
  };
}
