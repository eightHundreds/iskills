import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { exists } from '../core.js';
import { readJsonObject, writeJsonObject } from '../mcp/io.js';
import type { PluginInstallContext, PluginPackage } from './types.js';

export function codexMarketplacePath(ctx: PluginInstallContext): string {
  return join(ctx.home, '.agents/plugins/marketplace.json');
}

export function codexConfigPath(ctx: PluginInstallContext): string {
  return join(ctx.home, '.codex/config.toml');
}

export function codexCacheRoot(ctx: PluginInstallContext): string {
  return join(ctx.home, '.codex/plugins/cache');
}

export async function codexMarketplaceName(ctx: PluginInstallContext): Promise<string> {
  try {
    const doc = await readJsonObject(codexMarketplacePath(ctx));
    return typeof doc.name === 'string' && doc.name ? doc.name : 'iskills';
  } catch {
    return 'iskills';
  }
}

export function codexCachePath(
  ctx: PluginInstallContext,
  marketplace: string,
  name: string,
  version = '0.0.0',
): string {
  return join(codexCacheRoot(ctx), marketplace, name, version);
}

export async function writeCodexMarketplacePlugin(
  ctx: PluginInstallContext,
  name: string,
): Promise<void> {
  const path = codexMarketplacePath(ctx);
  const doc = (await exists(path)) ? await readJsonObject(path) : { name: 'iskills' };
  const plugins = Array.isArray(doc.plugins) ? doc.plugins : [];
  const next = plugins.filter(
    (entry) => !(entry && typeof entry === 'object' && (entry as { name?: unknown }).name === name),
  );
  next.push({
    name,
    source: { source: 'local', path: `./.agents/plugins/${name}` },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: 'Productivity',
  });
  doc.plugins = next;
  if (typeof doc.name !== 'string' || !doc.name) doc.name = 'iskills';
  await writeJsonObject(path, doc);
}

export async function codexMarketplaceHasPlugin(
  ctx: PluginInstallContext,
  name: string,
): Promise<boolean> {
  const path = codexMarketplacePath(ctx);
  if (!(await exists(path))) return false;
  const doc = await readJsonObject(path);
  if (!Array.isArray(doc.plugins)) return false;
  return doc.plugins.some(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      (entry as { name?: unknown }).name === name,
  );
}

export async function removeCodexMarketplacePlugin(
  ctx: PluginInstallContext,
  name: string,
): Promise<void> {
  const path = codexMarketplacePath(ctx);
  if (!(await exists(path))) return;
  const doc = await readJsonObject(path);
  if (!Array.isArray(doc.plugins)) return;
  doc.plugins = doc.plugins.filter(
    (entry) => !(entry && typeof entry === 'object' && (entry as { name?: unknown }).name === name),
  );
  await writeJsonObject(path, doc);
}

async function copyCache(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  const staging = `${destination}.${process.pid}.stage`;
  await rm(staging, { recursive: true, force: true });
  await cp(source, staging, { recursive: true, force: true, errorOnExist: false });
  await rm(destination, { recursive: true, force: true });
  await rename(staging, destination);
}

function pluginSection(name: string, marketplace: string): string {
  return `[plugins."${name}@${marketplace}"]`;
}

export async function setCodexPluginEnabled(
  ctx: PluginInstallContext,
  name: string,
  marketplace: string,
  enabled: boolean,
): Promise<void> {
  const path = codexConfigPath(ctx);
  let text = '';
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const header = pluginSection(name, marketplace);
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === header);
  if (start >= 0) {
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^\s*\[[^\]]+\]\s*$/.test(lines[index] ?? '')) {
        end = index;
        break;
      }
    }
    const body = lines.slice(start + 1, end);
    const filtered = body.filter((line) => !/^\s*enabled\s*=/.test(line));
    if (enabled) filtered.unshift('enabled = true');
    lines.splice(start + 1, end - start - 1, ...filtered);
  } else if (enabled) {
    if (text && !text.endsWith('\n')) lines.push('');
    lines.push(header, 'enabled = true');
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${lines.join('\n').replace(/\n*$/, '')}\n`, 'utf8');
}

export async function removeCodexPluginSection(
  ctx: PluginInstallContext,
  name: string,
  marketplace: string,
): Promise<void> {
  const path = codexConfigPath(ctx);
  let text = '';
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const header = pluginSection(name, marketplace);
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === header);
  if (start < 0) return;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[[^\]]+\]\s*$/.test(lines[index] ?? '')) {
      end = index;
      break;
    }
  }
  lines.splice(start, end - start);
  await writeFile(path, `${lines.join('\n').replace(/\n*$/, '')}\n`, 'utf8');
}

export async function installCodexPlugin(
  ctx: PluginInstallContext,
  name: string,
  pkg: PluginPackage,
): Promise<{ marketplace: string; path: string }> {
  const marketplace = await codexMarketplaceName(ctx);
  const path = codexCachePath(ctx, marketplace, name, pkg.manifest.version);
  await copyCache(pkg.path, path);
  const pluginRoot = dirname(path);
  const versionDir = basename(path);
  for (const entry of await readdir(pluginRoot, { withFileTypes: true }).catch(() => []))
    if (entry.name !== versionDir)
      await rm(join(pluginRoot, entry.name), { recursive: true, force: true });
  await writeCodexMarketplacePlugin(ctx, name);
  await setCodexPluginEnabled(ctx, name, marketplace, true);
  return { marketplace, path };
}

export async function uninstallCodexPlugin(
  ctx: PluginInstallContext,
  name: string,
  path: string,
): Promise<void> {
  const root = codexCacheRoot(ctx);
  const relativePath = relative(root, path);
  const parts = relativePath.split(sep);
  const cached = parts.length === 3 && parts[1] === name;
  const ownMarketplace = await codexMarketplaceName(ctx);
  const marketplace = cached ? parts[0]! : ownMarketplace;
  await removeCodexPluginSection(ctx, name, marketplace);
  if (marketplace === ownMarketplace) await removeCodexMarketplacePlugin(ctx, name);
  await rm(cached ? join(root, marketplace, name) : path, { recursive: true, force: true });
}
