import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { collectionPaths, readJson } from '../core.js';
import { writeJsonObject } from '../mcp/io.js';
import type { PluginInstallRecord, PluginScope } from './types.js';

interface PluginInstallState {
  installs: PluginInstallRecord[];
}

export function pluginInstallStatePath(): string {
  return join(collectionPaths().local, 'plugin-installs.json');
}

export async function readPluginInstallState(): Promise<PluginInstallState> {
  const raw = await readJson<Partial<PluginInstallState>>(pluginInstallStatePath(), { installs: [] });
  const installs = Array.isArray(raw.installs)
    ? raw.installs
        .filter(
          (entry): entry is PluginInstallRecord =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            typeof entry.plugin === 'string' &&
            typeof entry.agent === 'string' &&
            (entry.scope === 'project' || entry.scope === 'global') &&
            typeof entry.path === 'string' &&
            typeof entry.hash === 'string',
        )
        .map((entry) => ({ ...entry }))
    : [];
  return { installs };
}

async function writePluginInstallState(state: PluginInstallState): Promise<void> {
  await mkdir(dirname(pluginInstallStatePath()), { recursive: true });
  await writeJsonObject(pluginInstallStatePath(), {
    installs: [...state.installs].sort((left, right) =>
      `${left.plugin}\0${left.agent}\0${left.scope}`.localeCompare(
        `${right.plugin}\0${right.agent}\0${right.scope}`,
      ),
    ),
  });
}

export async function recordPluginInstall(record: PluginInstallRecord): Promise<void> {
  const state = await readPluginInstallState();
  state.installs = state.installs.filter(
    (entry) =>
      !(
        entry.plugin === record.plugin &&
        entry.agent === record.agent &&
        entry.scope === record.scope
      ),
  );
  state.installs.push(record);
  await writePluginInstallState(state);
}

export async function removePluginInstallRecord(
  plugin: string,
  agent: string,
  scope: PluginScope,
): Promise<void> {
  const state = await readPluginInstallState();
  state.installs = state.installs.filter(
    (entry) =>
      !(entry.plugin === plugin && entry.agent === agent && entry.scope === scope),
  );
  await writePluginInstallState(state);
}

export async function readInstallsForPlugin(plugin: string): Promise<PluginInstallRecord[]> {
  return (await readPluginInstallState()).installs.filter((entry) => entry.plugin === plugin);
}
