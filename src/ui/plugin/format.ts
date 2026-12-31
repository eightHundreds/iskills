import { agentDisplayName } from '../../domain/core.js';
import {
  pluginAgentIds,
  type CollectedPlugin,
  type PluginInstallContext,
  type PluginInstallReviewTarget,
  type PluginLocationEntry,
} from '../../domain/plugin/index.js';
import type { BrowserFocus, DetailFieldId } from '../browser/types.js';
import {
  TAG_FILTER_ALL,
  filterTaggedItems,
  peekFieldRows,
  taggedTagOptions,
  type BrowseListItem,
  type BrowseTagOption,
  type CollectionDetailFieldRow,
  type ShortcutHelpSection,
} from '../browser/format.js';
import { t } from '../../i18n/index.js';

export function pluginAgentLabel(agent: string): string {
  return agent === 'agents' ? t('cmd.agentDisplayAgents') : agentDisplayName(agent);
}

export function displayPluginPath(path: string, ctx: PluginInstallContext): string {
  const cwd = ctx.cwd.endsWith('/') ? ctx.cwd.slice(0, -1) : ctx.cwd;
  if (path === cwd) return '.';
  if (path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  const home = ctx.home.endsWith('/') ? ctx.home.slice(0, -1) : ctx.home;
  if (path === home) return '~';
  if (path.startsWith(`${home}/`)) return `~/${path.slice(home.length + 1)}`;
  return path;
}

export function pluginSourceLabel(plugin: CollectedPlugin): string {
  if (plugin.source.type === 'git') return t('common.git');
  if (plugin.source.type === 'local') return t('common.local');
  return t('common.unknown');
}

export function locationKey(entry: PluginLocationEntry): string {
  return `location:${entry.agent}:${entry.scope}:${entry.path}`;
}

export function collectionKey(plugin: CollectedPlugin): string {
  return `plugin:${plugin.name}`;
}

export function locationListItem(
  entry: PluginLocationEntry,
  ctx: PluginInstallContext
): BrowseListItem {
  return {
    id: locationKey(entry),
    name: entry.plugin,
    summary: displayPluginPath(entry.path, ctx),
  };
}

export function collectedListItem(plugin: CollectedPlugin): BrowseListItem {
  return {
    id: collectionKey(plugin),
    name: plugin.name,
    summary: plugin.note.trim() || plugin.description.trim(),
  };
}

export function groupLocationsByAgent(
  entries: PluginLocationEntry[]
): { agent: string; entries: PluginLocationEntry[] }[] {
  const grouped = new Map<string, PluginLocationEntry[]>();
  for (const entry of entries) {
    const list = grouped.get(entry.agent) ?? [];
    list.push(entry);
    grouped.set(entry.agent, list);
  }
  const known = pluginAgentIds();
  const knownSet = new Set<string>(known);
  const extras = [...grouped.keys()]
    .filter((id) => !knownSet.has(id))
    .sort((left, right) => left.localeCompare(right));
  return [...known, ...extras]
    .filter((id) => grouped.has(id))
    .map((id) => ({ agent: id, entries: grouped.get(id) ?? [] }));
}

function collectedAsTagged(item: CollectedPlugin): CollectedPlugin & { id: string } {
  return { ...item, id: collectionKey(item) };
}

export function collectedTagOptions(items: CollectedPlugin[]): BrowseTagOption[] {
  return taggedTagOptions(items.map(collectedAsTagged));
}

export function locationTagOptions(entries: PluginLocationEntry[]): BrowseTagOption[] {
  return [
    {
      key: TAG_FILTER_ALL,
      label: t('common.all'),
      ids: entries.map(locationKey),
    },
  ];
}

export function filterCollectedPlugins(
  items: CollectedPlugin[],
  tag: string,
  query: string
): CollectedPlugin[] {
  const tagged = filterTaggedItems(items.map(collectedAsTagged), tag);
  const needle = query.trim().toLowerCase();
  if (!needle) return tagged;
  return tagged.filter((item) =>
    [item.name, item.description, item.note, ...item.tags, ...item.skills, ...item.mcps]
      .some((part) => part.toLowerCase().includes(needle)),
  );
}

export function filterPluginLocations(
  entries: PluginLocationEntry[],
  query: string
): PluginLocationEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter((entry) =>
    [entry.plugin, entry.agent, entry.scope, entry.path, entry.version ?? '']
      .some((part) => part.toLowerCase().includes(needle)),
  );
}

export function pluginPeekCurrent<T>(
  focus: BrowserFocus,
  current: T | undefined
): T | undefined {
  return focus === 'list' || focus === 'detail' ? current : undefined;
}

export function pluginDetailEditableFields(collection: boolean): DetailFieldId[] {
  return collection ? ['tags', 'note'] : [];
}

export function pluginCollectionDetailRows(
  plugin: CollectedPlugin | undefined,
  locationCount: number,
  width: number,
  viewportHeight: number
): CollectionDetailFieldRow[] {
  if (!plugin) return [{ text: t('plugin.selectToView'), muted: true }];
  const componentBudget = Math.max(2, Math.min(4, Math.floor(viewportHeight * 0.2)));
  const rows: CollectionDetailFieldRow[] = [
    { text: plugin.name, bold: true },
    ...peekFieldRows(t('common.version'), plugin.version ?? '—', width, 1),
    ...peekFieldRows(t('common.source'), pluginSourceLabel(plugin), width, 1),
    ...peekFieldRows(
      t('common.tags'),
      plugin.tags.length ? plugin.tags.map((tag) => `[${tag}]`).join(' ') : '--',
      width,
      2,
      { field: 'tags' }
    ),
    ...peekFieldRows(t('common.note'), plugin.note.trim() || t('common.none'), width, 2, {
      field: 'note',
    }),
    ...peekFieldRows(
      t('plugin.skills'),
      plugin.skills.length ? plugin.skills.join(t('common.listSep')) : t('common.none'),
      width,
      componentBudget
    ),
    ...peekFieldRows(
      t('plugin.mcps'),
      plugin.mcps.length ? plugin.mcps.join(t('common.listSep')) : t('common.none'),
      width,
      componentBudget
    ),
    ...peekFieldRows(t('plugin.locations'), String(locationCount), width, 1),
  ];
  const descriptionBudget = viewportHeight - rows.length - 1;
  if (descriptionBudget >= 1) {
    rows.push(
      { text: '' },
      ...peekFieldRows(
        t('common.description'),
        plugin.description || t('common.noDescription'),
        width,
        descriptionBudget,
        { mutedValue: true }
      )
    );
  }
  return rows.slice(0, viewportHeight);
}

export function pluginLocationDetailRows(
  entry: PluginLocationEntry | undefined,
  ctx: PluginInstallContext,
  width: number,
  viewportHeight: number
): CollectionDetailFieldRow[] {
  if (!entry) return [{ text: t('plugin.selectToView'), muted: true }];
  return [
    { text: entry.plugin, bold: true },
    ...peekFieldRows(
      t('common.location'),
      `${pluginAgentLabel(entry.agent)} · ${
        entry.scope === 'project' ? t('common.project') : t('common.global')
      }`,
      width,
      2
    ),
    ...peekFieldRows(t('common.path'), displayPluginPath(entry.path, ctx), width, 2),
    ...peekFieldRows(t('common.version'), entry.version ?? '—', width, 1),
    ...peekFieldRows(
      t('common.collectionStatus'),
      entry.collected ? entry.collected : t('browser.notInCollection'),
      width,
      1
    ),
  ].slice(0, viewportHeight);
}

export function pluginShortcutHelpSections(): ShortcutHelpSection[] {
  return [
    {
      id: 'nav',
      title: t('browser.helpNav'),
      items: [
        { label: t('plugin.helpNavMove'), keys: '↑/↓' },
        { label: t('plugin.helpNavTab'), keys: '←/→' },
        { label: t('plugin.helpNavAgent'), keys: '[ / ]' },
        { label: t('browser.helpNavGroup'), keys: 'g' },
        { label: t('plugin.helpNavFilter'), keys: '/' },
        { label: t('plugin.helpNavDetail'), keys: '→' },
      ],
    },
    {
      id: 'select',
      title: t('browser.helpSelect'),
      items: [
        { label: t('plugin.helpSelectToggle'), keys: 'Space' },
        { label: t('plugin.helpSelectEnter'), keys: 'Enter' },
      ],
    },
    {
      id: 'collect',
      title: t('browser.helpCollect'),
      items: [
        { label: t('plugin.helpCollectImport'), keys: 'i' },
        { label: t('plugin.helpMore'), keys: 'm' },
      ],
    },
    {
      id: 'maintain',
      title: t('browser.helpMaintain'),
      items: [
        { label: t('common.tags'), keys: 't' },
        { label: t('common.note'), keys: 'n' },
        { label: t('common.renameTag'), keys: 'r' },
        { label: t('common.update'), keys: 'u' },
        { label: t('plugin.helpDelete'), keys: 'd' },
      ],
    },
  ];
}

export function labeledPluginInstallTargets(
  targets: readonly PluginInstallReviewTarget[],
  ctx: PluginInstallContext,
): { value: string; projectLabel?: string; globalLabel?: string }[] {
  return targets.map((target) => {
    const label = pluginAgentLabel(target.value);
    return {
      value: target.value,
      ...(target.projectPath
        ? { projectLabel: `${label} (${displayPluginPath(target.projectPath, ctx)})` }
        : {}),
      ...(target.globalPath
        ? { globalLabel: `${label} (${displayPluginPath(target.globalPath, ctx)})` }
        : {}),
    };
  });
}
