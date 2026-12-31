/**
 * Pure view formatting + focus ladder (no React TUI components).
 * Column/row strings, filters, modal copy, detail text model.
 */
import type { DetailFieldId, SkillGroup } from './types.js';
import type { FooterItem } from '../footer/types.js';
import { matchesSkill } from '../../domain/skill-query.js';
import type { Skill, SkillLink, SkillMetadata } from '../../domain/types.js';
import { skillFieldLabels } from '../skill-labels.js';
import { t } from '../../i18n/index.js';
import { padColumns, sliceColumns, textWidth, wrapColumns } from '../components/terminal-layout.js';
import { peekActionChips, type DetailActionChip } from './detail-actions.js';

export {
  focusAfterDownFromAgents,
  focusAfterDownFromTabs,
  focusAfterUpFromList,
  focusAfterUpFromTags,
  nextAgent,
  nextMainTab,
} from './browse-nav.js';
import type { BrowserFocus } from './types.js';
export type BrowseFocusLevel = BrowserFocus;

/** Activatable fields in the right peek column (collection only). */
export function detailEditableFields(
  collection: boolean,
  skill?: Pick<Skill, 'source'>
): DetailFieldId[] {
  if (!collection) return [];
  if (isGitHubSourceUrl(skill?.source?.url)) return ['source', 'tags', 'note', 'namespace'];
  return ['tags', 'note'];
}

/** Index to land on when `→` / list Enter enters the detail column (tags, not source). */
export function detailEntryFieldIndex(fields: readonly DetailFieldId[]): number {
  const index = fields.indexOf('tags');
  return index >= 0 ? index : 0;
}

function parseGitRemote(url: string): { host: string; path: string } | undefined {
  const scp = !url.includes('://') ? url.match(/^(?:[^@]+@)?([^:]+):(.+)$/) : null;
  const candidate = scp ? `ssh://${scp[1]}/${scp[2]}` : url;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'file:') {
      const filePath = decodeURIComponent(parsed.pathname).replace(/\.git\/?$/i, '').replace(/\/$/, '');
      return { host: 'file', path: filePath };
    }
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith('www.')) host = host.slice(4);
    const path = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    if (!host) return undefined;
    return { host, path };
  } catch {
    return undefined;
  }
}

/** Interaction affordance: only github.com (not gist / Enterprise / other git hosts). */
export function isGitHubSourceUrl(url: string | undefined): boolean {
  return Boolean(url?.trim() && parseGitRemote(url)?.host === 'github.com');
}

// ─── list / column formatting ───────────────────────────────────────────────

export type SkillRow =
  | { type: 'group'; name: string; skills: Skill[] }
  | { type: 'skill'; group: string; skill: Skill };
export function untaggedLabel(): string {
  return t('common.untagged');
}

export function skillGroups(skill: Skill): string[] {
  return [...new Set(skill.tags?.length ? skill.tags : [untaggedLabel()])];
}

export function groupedRows(skills: Skill[], query: string): SkillRow[] {
  if (query.trim()) {
    return skills
      .filter((skill) => matchesSkill(skill, query))
      .map((skill) => ({ type: 'skill', group: skillGroups(skill).join(' · '), skill }));
  }
  const groups = new Map<string, Skill[]>();
  for (const skill of skills) {
    for (const tag of skillGroups(skill)) {
      const group = groups.get(tag) ?? [];
      group.push(skill);
      groups.set(tag, group);
    }
  }
  const sorted = [...groups].sort(([left], [right]) => {
    if (left === right) return 0;
    return left === untaggedLabel() ? 1 : right === untaggedLabel() ? -1 : left.localeCompare(right);
  });
  if (sorted.length === 1 && sorted[0]?.[0] === untaggedLabel()) {
    return sorted[0][1].map((skill) => ({ type: 'skill', group: '', skill }));
  }
  const rows: SkillRow[] = [];
  for (const [name, group] of sorted) {
    rows.push({ type: 'group', name, skills: group });
    rows.push(...group.map((skill) => ({ type: 'skill' as const, group: name, skill })));
  }
  return rows;
}

export function flatRows(skills: Skill[], query: string): SkillRow[] {
  return skills
    .filter((skill) => matchesSkill(skill, query))
    .map((skill) => ({ type: 'skill', group: '', skill }));
}

export const TAG_FILTER_ALL = '__all__';

/** Tag-sidebar option shared by skill and MCP browse. */
export interface BrowseTagOption {
  key: string;
  label: string;
  ids: string[];
}

export interface TaggedBrowseItem {
  id: string;
  tags: string[];
}

export function taggedItemGroups(items: TaggedBrowseItem[]): { name: string; ids: string[] }[] {
  const untagged = untaggedLabel();
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const tags = item.tags.length ? [...new Set(item.tags)] : [untagged];
    for (const tag of tags) {
      const list = groups.get(tag) ?? [];
      list.push(item.id);
      groups.set(tag, list);
    }
  }
  return [...groups]
    .sort(([left], [right]) => {
      if (left === right) return 0;
      return left === untagged ? 1 : right === untagged ? -1 : left.localeCompare(right);
    })
    .filter(([name]) => !(name === untagged && groups.size === 1))
    .map(([name, ids]) => ({ name, ids }));
}

export function taggedTagOptions(items: TaggedBrowseItem[]): BrowseTagOption[] {
  return [
    { key: TAG_FILTER_ALL, label: t('common.all'), ids: items.map((item) => item.id) },
    ...taggedItemGroups(items).map((group) => ({
      key: group.name,
      label: group.name,
      ids: group.ids,
    })),
  ];
}

export function filterTaggedItems<T extends TaggedBrowseItem>(items: T[], tag: string): T[] {
  if (tag === TAG_FILTER_ALL) return items;
  if (tag === untaggedLabel()) return items.filter((item) => item.tags.length === 0);
  return items.filter((item) => item.tags.includes(tag));
}

export function skillsForTagFilter(skills: Skill[], tag: string): Skill[] {
  if (tag === TAG_FILTER_ALL) return skills;
  if (tag === untaggedLabel()) {
    return skills.filter((skill) => {
      const groups = skillGroups(skill);
      return groups.length === 1 && groups[0] === untaggedLabel();
    });
  }
  return skills.filter((skill) => skillGroups(skill).includes(tag));
}

export function tagFilterOptions(
  skills: Skill[],
  groups: Extract<SkillRow, { type: 'group' }>[]
): { key: string; label: string; skills: Skill[]; ids: string[] }[] {
  return [
    {
      key: TAG_FILTER_ALL,
      label: t('common.all'),
      skills,
      ids: skills.map((skill) => skill.path),
    },
    ...groups.map((group) => ({
      key: group.name,
      label: group.name,
      skills: group.skills,
      ids: group.skills.map((skill) => skill.path),
    })),
  ];
}
export function listSkillSummary(skill: Skill, preferNote: boolean, maxColumns: number): string {
  const raw = (preferNote && skill.note?.trim()) || skill.description?.trim() || '';
  if (!raw || maxColumns <= 0) return '';
  if (textWidth(raw) <= maxColumns) return raw;
  return `${sliceColumns(raw, 0, Math.max(1, maxColumns - 1))}…`;
}

export function selectableSkills(row: SkillRow): Skill[] {
  return row.type === 'group' ? row.skills : [row.skill];
}

export interface DetailContentLine {
  label?: string;
  value: string;
  muted?: boolean;
  field?: DetailFieldId;
}

export function detailFieldLines(
  label: string,
  value: string,
  width: number,
  muted = false
): DetailContentLine[] {
  const labelText = `${label}  `;
  const indentation = ' '.repeat(textWidth(labelText));
  const valueWidth = Math.max(1, width - textWidth(labelText));
  return value
    .split(/\r?\n/)
    .flatMap((paragraph) => wrapColumns(paragraph, valueWidth))
    .map((line, index) => index === 0
      ? { label: labelText, value: line, muted }
      : { value: `${indentation}${line}`, muted });
}

export function detailContentLines(
  skill: Skill,
  metadata: SkillMetadata,
  links: SkillLink[],
  collection: boolean,
  source: string,
  frameWidth: number
): DetailContentLine[] {
  const width = Math.max(1, frameWidth - 4);
  const lines = detailFieldLines(skillFieldLabels().description, skill.description || t('common.noDescription'), width, true);
  if (!collection) {
    return [
      ...lines,
      ...detailFieldLines(skillFieldLabels().location, skill.path, width),
      ...detailFieldLines(
        skillFieldLabels().collectionStatus,
        skill.fromCollection ? t('browser.inCollection') : t('browser.notInCollection'),
        width
      ),
    ];
  }

  const tagged = (field: DetailFieldId, rows: DetailContentLine[]): DetailContentLine[] =>
    rows.map((line) => ({ ...line, field }));
  const sourceLines = detailFieldLines(skillFieldLabels().source, source, width);
  lines.push(
    ...tagged(
      'tags',
      detailFieldLines(skillFieldLabels().tags, metadata.tags.length ? metadata.tags.join(', ') : t('common.none'), width)
    ),
    ...tagged(
      'note',
      detailFieldLines(skillFieldLabels().note, metadata.note || t('common.none'), width)
    ),
    ...(isGitHubSourceUrl(metadata.source.url) ? tagged('source', sourceLines) : sourceLines)
  );
  if (metadata.source.path) {
    lines.push(...detailFieldLines(skillFieldLabels().path, metadata.source.path, width));
  }
  lines.push(
    ...tagged('location', detailFieldLines(skillFieldLabels().location, skill.path, width))
  );
  const related = detailFieldLines(
    skillFieldLabels().relatedLocations,
    String(links.length),
    width
  );
  lines.push(...(links.length ? tagged('relatedLocations', related) : related));
  if (isGitHubSourceUrl(metadata.source.url)) lines.push(...tagged('namespace', detailFieldLines(t('import.namespace'), metadata.namespace?.name ?? t('common.none'), width)));
  if (metadata.namespace) lines.push(...detailFieldLines(t('browser.originalSkillName'), metadata.namespace.originalName, width));
  return lines;
}

/** Full list of origin / usage / dependent paths (fullscreen related-locations pane). */
export function relatedLocationLines(
  links: SkillLink[],
  frameWidth: number
): DetailContentLine[] {
  const width = Math.max(1, frameWidth - 4);
  if (!links.length) return [{ value: t('common.none'), muted: true }];
  return links.flatMap((link) =>
    detailFieldLines(
      link.kind === 'origin'
        ? t('common.origin')
        : link.kind === 'usage'
          ? t('common.usage')
          : t('common.dependent'),
      link.path,
      width,
      true
    )
  );
}

/** Unique activatable fields in visual order (fullscreen collection detail). */
export function fieldsInDetailLines(
  lines: readonly Pick<DetailContentLine, 'field'>[]
): DetailFieldId[] {
  const fields: DetailFieldId[] = [];
  for (const line of lines) {
    const field = line.field;
    if (!field) continue;
    if (fields.includes(field)) continue;
    fields.push(field);
  }
  return fields;
}

export function firstLineIndexForField(
  lines: readonly Pick<DetailContentLine, 'field'>[],
  field: DetailFieldId | undefined
): number {
  if (!field) return 0;
  const index = lines.findIndex((line) => line.field === field);
  return index < 0 ? 0 : index;
}

/** Keep a content line inside the fullscreen detail viewport. */
export function clampDetailOffsetToLine(
  lineIndex: number,
  offset: number,
  viewportHeight: number,
  maxOffset: number
): number {
  const view = Math.max(1, viewportHeight);
  if (lineIndex < offset) return Math.max(0, Math.min(maxOffset, lineIndex));
  if (lineIndex >= offset + view) {
    return Math.max(0, Math.min(maxOffset, lineIndex - view + 1));
  }
  return Math.max(0, Math.min(maxOffset, offset));
}

/**
 * Fullscreen collection: ↑/↓ moves field focus; at the first/last field
 * the same keys scroll remaining content. Non-collection: scroll only.
 */
export function reduceFullscreenDetailNav(input: {
  fieldIndex: number;
  fieldCount: number;
  offset: number;
  maxOffset: number;
  arrow: 'up' | 'down';
}): { fieldIndex: number; offset: number; fieldChanged: boolean } {
  const fieldIndex = Math.max(0, Math.min(Math.max(0, input.fieldCount - 1), input.fieldIndex));
  const offset = Math.max(0, Math.min(input.maxOffset, input.offset));
  if (input.fieldCount <= 0) {
    const nextOffset =
      input.arrow === 'up' ? Math.max(0, offset - 1) : Math.min(input.maxOffset, offset + 1);
    return { fieldIndex: 0, offset: nextOffset, fieldChanged: false };
  }
  if (input.arrow === 'up') {
    if (fieldIndex > 0) return { fieldIndex: fieldIndex - 1, offset, fieldChanged: true };
    return { fieldIndex, offset: Math.max(0, offset - 1), fieldChanged: false };
  }
  if (fieldIndex < input.fieldCount - 1) {
    return { fieldIndex: fieldIndex + 1, offset, fieldChanged: true };
  }
  return { fieldIndex, offset: Math.min(input.maxOffset, offset + 1), fieldChanged: false };
}

/** Keys for the fullscreen skill-detail phase (replaces the browse footer). */
export function fullscreenDetailFooterItems(
  collection: boolean,
  detailField: DetailFieldId | undefined,
  relatedLocationCount = 0
): FooterItem[] {
  const items: FooterItem[] = [];
  if (collection) {
    items.push({ key: '↑↓', label: t('common.move') });
    const field = detailField ?? 'tags';
    const canOpenRelated = relatedLocationCount > 0;
    if (field === 'relatedLocations' && canOpenRelated) {
      items.push({ key: 'Enter/→', label: t('common.relatedLocations') });
    } else {
      if (field === 'source') items.push({ key: 'Enter', label: t('common.enter') });
      else if (field === 'location') items.push({ key: 'Enter', label: t('common.copy') });
      else items.push({ key: 'Enter', label: t('common.edit') });
      if (canOpenRelated) items.push({ key: '→', label: t('common.relatedLocations') });
    }
    items.push(
      { key: 'n', label: t('common.note') },
      { key: 't', label: t('common.tags') },
      { key: 's', label: t('common.source') },
    );
  }
  items.push({ key: 'Esc', label: t('common.back') });
  return items;
}

/** One shortcut binding for the interactive help panel. */
export interface ShortcutHelpItem {
  label: string;
  keys: string;
}

/** Expandable group in the shortcut help tree. */
export interface ShortcutHelpSection {
  id: string;
  title: string;
  items: ShortcutHelpItem[];
}

/**
 * Shortcut help catalog (description left / keys right in the panel).
 * Style: ◆/› groups with expand-collapse, like common TUI shortcut browsers.
 */
export function shortcutHelpSections(): ShortcutHelpSection[] {
  return [
    {
      id: 'nav',
      title: t('browser.helpNav'),
      items: [
        { label: t('browser.helpNavMove'), keys: '↑/↓' },
        { label: t('browser.helpNavTab'), keys: '←/→' },
        { label: t('browser.helpNavDetail'), keys: '→' },
        { label: t('browser.helpNavFilter'), keys: '/' },
        { label: t('browser.helpNavGroup'), keys: 'g' },
      ],
    },
    {
      id: 'select',
      title: t('browser.helpSelect'),
      items: [
        { label: t('browser.helpSelectToggle'), keys: 'Space' },
        { label: t('browser.helpSelectEnter'), keys: 'Enter' },
      ],
    },
    {
      id: 'collect',
      title: t('browser.helpCollect'),
      items: [
        { label: t('browser.helpCollectImport'), keys: 'i' },
        { label: t('browser.helpCollectSource'), keys: 'Enter' },
      ],
    },
    {
      id: 'maintain',
      title: t('browser.helpMaintain'),
      items: [
        { label: t('browser.helpMaintainTag'), keys: 't' },
        { label: t('browser.helpMaintainUpdate'), keys: 'u' },
        { label: t('browser.helpMaintainMore'), keys: 'm' },
        { label: t('browser.helpMaintainSync'), keys: 's' },
        { label: t('browser.helpMaintainDelete'), keys: 'd' },
      ],
    },
    {
      id: 'global',
      title: t('browser.helpGlobal'),
      items: [
        { label: t('browser.helpGlobalHelp'), keys: '?' },
        { label: t('browser.helpGlobalQuit'), keys: 'q' },
        { label: t('browser.helpGlobalEsc'), keys: 'Esc' },
      ],
    },
  ];
}

/** Flat lines for simple info panels / tests (expanded, no tree marks). */
export function shortcutModalContent(): string[] {
  const lines: string[] = [];
  for (const section of shortcutHelpSections()) {
    lines.push(`${section.title} ${'─'.repeat(Math.max(4, 40 - section.title.length))}`);
    for (const item of section.items) {
      lines.push(` ${item.keys.padEnd(8)} ${item.label}`);
    }
  }
  return lines;
}

export function moreActionModalContent(scope: string): string[] {
  return [scope, '', `› ${t('browser.materializeAction')}`];
}

export function categorySidebarLine(
  current: boolean,
  label: string,
  count: number,
  width: number
): string {
  const prefix = current ? '› ' : '  ';
  const countText = String(count);
  const labelPart = `${prefix}${label}`;
  const gap = Math.max(1, width - textWidth(labelPart) - textWidth(countText));
  return padColumns(`${labelPart}${' '.repeat(gap)}${countText}`, width);
}

const GIT_HOST_BRANDS: Readonly<Record<string, string>> = {
  'github.com': 'GitHub',
  'gitlab.com': 'GitLab',
  'bitbucket.org': 'Bitbucket',
  'codeberg.org': 'Codeberg',
  'gitee.com': 'Gitee',
};

/**
 * Compact git origin for peek panel, e.g. `GitHub: mattpocock/skills`.
 * Falls back to plain `Git` when the URL cannot be parsed into host + path.
 */
export function formatGitSourceLabel(url: string): string {
  const parsed = parseGitRemote(url);
  if (!parsed) return t('common.git');
  if (parsed.host === 'file') {
    return parsed.path ? `file: ${parsed.path}` : t('common.git');
  }
  let path = parsed.path;
  if (!parsed.host || !path) return t('common.git');
  // GitHub repos are always owner/repo; drop tree/blob/extra segments if present.
  if (parsed.host === 'github.com') {
    const parts = path.split('/').filter(Boolean);
    if (parts.length >= 2) path = `${parts[0]}/${parts[1]}`;
  }
  const brand = GIT_HOST_BRANDS[parsed.host] ?? parsed.host;
  return `${brand}: ${path}`;
}

export function collectionSourceLabel(skill: Pick<Skill, 'source'>): string {
  const source = skill.source;
  if (!source) return t('common.unknown');
  if (source.type === 'git' && source.url) return formatGitSourceLabel(source.url);
  if (source.type === 'local' || source.path) return t('common.local');
  if (source.type === 'unknown' && source.path) return t('common.local');
  if (source.type === 'unknown') return t('common.local');
  return source.type;
}

export function collectionVersionLabel(skill: Pick<Skill, 'source'>): string | undefined {
  const version = skill.source?.commit ?? skill.source?.ref;
  return version?.trim() || undefined;
}

export function collectionCategoryLines(
  options: { label: string; count: number }[],
  cursor: number,
  isActive: boolean,
  width: number,
  viewportHeight: number
): string[] {
  const active = Math.max(0, Math.min(cursor, options.length - 1));
  const offset = Math.max(
    0,
    Math.min(active - Math.floor(viewportHeight / 2), options.length - viewportHeight)
  );
  const visible = options.slice(offset, offset + viewportHeight);
  const lines = visible.map((option, visibleIndex) => {
    const index = offset + visibleIndex;
    return categorySidebarLine(isActive && index === active, option.label, option.count, width);
  });
  while (lines.length < viewportHeight) lines.push('');
  return lines.slice(0, viewportHeight);
}

export const COLLECTION_SKILL_PREFIX_WIDTH = 4;

export interface BrowseListItem {
  id: string;
  name: string;
  summary: string;
  mark?: string;
  badge?: string;
}

export function collectionSkillPrefix(current: boolean, picked: boolean): string {
  return `${current ? '›' : ' '} ${picked ? '▣' : ' '} `;
}

export function browseListColumnLines(
  items: BrowseListItem[],
  cursor: number,
  isActive: boolean,
  listWidth: number,
  viewportHeight: number,
  selected: Set<string>,
  emptyLabel?: string
): {
  lines: string[];
  skillOffset: number;
  activeLineIndexes: Set<number>;
  selectedLineIndexes: Set<number>;
} {
  const activeLineIndexes = new Set<number>();
  const selectedLineIndexes = new Set<number>();
  if (items.length === 0) {
    const lines = [padColumns(emptyLabel ?? t('browser.noMatchingSkills'), listWidth)];
    while (lines.length < viewportHeight) lines.push('');
    return {
      lines: lines.slice(0, viewportHeight),
      skillOffset: 0,
      activeLineIndexes,
      selectedLineIndexes,
    };
  }
  const skillViewport = Math.max(1, Math.floor(viewportHeight / 2));
  const active = Math.max(0, Math.min(cursor, items.length - 1));
  const skillOffset = Math.max(
    0,
    Math.min(active - Math.floor(skillViewport / 2), Math.max(0, items.length - skillViewport))
  );
  const visible = items.slice(skillOffset, skillOffset + skillViewport);
  const lines: string[] = [];
  for (let visibleIndex = 0; visibleIndex < visible.length; visibleIndex += 1) {
    const item = visible[visibleIndex];
    if (!item) continue;
    const index = skillOffset + visibleIndex;
    const current = isActive && index === active;
    const picked = selected.has(item.id);
    const prefix = collectionSkillPrefix(current, picked);
    const badgeText = item.badge ? ` ${item.badge}` : '';
    const nameLineIndex = lines.length;
    lines.push(padColumns(`${prefix}${item.mark ?? ''}${item.name}${badgeText}`, listWidth));
    const summaryPrefix = ' '.repeat(COLLECTION_SKILL_PREFIX_WIDTH);
    lines.push(item.summary ? `${summaryPrefix}${item.summary}` : summaryPrefix);
    if (current) {
      activeLineIndexes.add(nameLineIndex);
      activeLineIndexes.add(nameLineIndex + 1);
    } else if (picked) {
      selectedLineIndexes.add(nameLineIndex);
    }
  }
  while (lines.length < viewportHeight) lines.push('');
  return {
    lines: lines.slice(0, viewportHeight),
    skillOffset,
    activeLineIndexes,
    selectedLineIndexes,
  };
}

export function collectionSkillNameLine(
  row: Extract<SkillRow, { type: 'skill' }>,
  index: number,
  active: number,
  isActive: boolean,
  selected: Set<string>,
  updates: Set<string>,
  updatingSkillName: string | undefined,
  listWidth: number,
  updatingFrame = '⠋'
): string {
  const skill = row.skill;
  const current = isActive && index === active;
  const picked = selected.has(skill.path);
  const prefix = collectionSkillPrefix(current, picked);
  const badges = [
    updatingSkillName === skill.name ? updatingFrame : updates.has(skill.name) ? '↑' : '',
  ].filter(Boolean);
  const badgeText = badges.length ? ` ${badges.join(' ')}` : '';
  const mark = skill.isReference ? `${t('browser.referencePrefix')} ` : '';
  return padColumns(`${prefix}${mark}${skill.name}${badgeText}`, listWidth);
}

export function collectionListColumnLines(
  rows: SkillRow[],
  cursor: number,
  isActive: boolean,
  preferNote: boolean,
  listWidth: number,
  viewportHeight: number,
  selected: Set<string>,
  updates: Set<string>,
  updatingSkillName: string | undefined,
  updatingFrame = '⠋'
): { lines: string[]; skillOffset: number; activeLineIndexes: Set<number>; selectedLineIndexes: Set<number> } {
  const activeLineIndexes = new Set<number>();
  const selectedLineIndexes = new Set<number>();
  if (rows.length === 0) {
    const lines = [padColumns(t('browser.noMatchingSkills'), listWidth)];
    while (lines.length < viewportHeight) lines.push('');
    return {
      lines: lines.slice(0, viewportHeight),
      skillOffset: 0,
      activeLineIndexes,
      selectedLineIndexes,
    };
  }
  const skillViewport = Math.max(1, Math.floor(viewportHeight / 2));
  const active = Math.max(0, Math.min(cursor, rows.length - 1));
  const skillOffset = Math.max(
    0,
    Math.min(active - Math.floor(skillViewport / 2), Math.max(0, rows.length - skillViewport))
  );
  const visible = rows.slice(skillOffset, skillOffset + skillViewport);
  const summaryWidth = Math.max(8, listWidth - 2);
  const lines: string[] = [];
  for (let visibleIndex = 0; visibleIndex < visible.length; visibleIndex += 1) {
    const row = visible[visibleIndex];
    if (row?.type !== 'skill') continue;
    const index = skillOffset + visibleIndex;
    const nameLineIndex = lines.length;
    lines.push(collectionSkillNameLine(
      row,
      index,
      active,
      isActive,
      selected,
      updates,
      updatingSkillName,
      listWidth,
      updatingFrame
    ));
    const summary = listSkillSummary(row.skill, preferNote, summaryWidth);
    const summaryPrefix = ' '.repeat(COLLECTION_SKILL_PREFIX_WIDTH);
    lines.push(summary ? `${summaryPrefix}${summary}` : summaryPrefix);
    if (isActive && index === active) {
      activeLineIndexes.add(nameLineIndex);
      activeLineIndexes.add(nameLineIndex + 1);
    } else if (selected.has(row.skill.path)) {
      selectedLineIndexes.add(nameLineIndex);
    }
  }
  while (lines.length < viewportHeight) lines.push('');
  return {
    lines: lines.slice(0, viewportHeight),
    skillOffset,
    activeLineIndexes,
    selectedLineIndexes,
  };
}

export interface CollectionDetailFieldRow {
  /** Discriminant: omitted/false = field row (vs action chip row). */
  action?: false;
  /** Value text, or full-line text when `label` is omitted. */
  text: string;
  /** Optional field label; rendered muted and left-padded to a fixed width. */
  label?: string;
  bold?: boolean;
  /** Mute the value (or whole line when no label). Labels are always muted. */
  muted?: boolean;
  primary?: boolean;
  /** Marks a focusable field row in the right column (all wrapped lines share id). */
  field?: DetailFieldId;
}

export interface CollectionDetailActionRow {
  action: true;
  chips: DetailActionChip[];
}

export type CollectionDetailRow = CollectionDetailFieldRow | CollectionDetailActionRow;

/**
 * Fixed label column width for the master-detail peek pane.
 * Must fit the longest field label in the active locale (en: "Description")
 * plus a gap so label and value do not run together.
 */
export function detailLabelWidth(): number {
  const labels = [
    t('common.source'),
    t('common.version'),
    t('common.tags'),
    t('common.note'),
    t('common.location'),
    t('common.collectionStatus'),
    t('common.reference'),
    t('common.local'),
    t('common.description'),
  ];
  return Math.max(6, ...labels.map((label) => textWidth(label))) + 1;
}

/** Pin an action row to the bottom of the peek column; pad so it does not sit on content. */
export function pinPeekAction(
  content: CollectionDetailRow[],
  action: CollectionDetailActionRow,
  viewportHeight: number
): CollectionDetailRow[] {
  if (viewportHeight <= 1) return content.slice(0, Math.max(0, viewportHeight));
  const actionBlock: CollectionDetailRow[] =
    viewportHeight >= 3 ? [{ text: '' }, action] : [action];
  const budget = Math.max(1, viewportHeight - actionBlock.length);
  const clipped = content.slice(0, budget);
  while (clipped.length < budget) clipped.push({ text: '' });
  return [...clipped, ...actionBlock];
}

/** Label + value rows for the master-detail peek column (label column is fixed-width). */
export function peekFieldRows(
  label: string,
  value: string,
  width: number,
  maxLines: number,
  options: { mutedValue?: boolean; field?: DetailFieldId } = {}
): CollectionDetailFieldRow[] {
  const valueWidth = Math.max(1, width - detailLabelWidth());
  const lines = wrapColumns(value || t('common.none'), valueWidth).slice(0, maxLines);
  return lines.map((line, index) => ({
    text: line,
    label: index === 0 ? label : '',
    ...(options.mutedValue ? { muted: true } : {}),
    ...(options.field ? { field: options.field } : {}),
  }));
}

export function browseDetailRows(
  skill: Skill | undefined,
  width: number,
  viewportHeight: number,
  collection: boolean,
  updates: Set<string>,
  updatingSkillName: string | undefined,
  updatingFrame = '⠋'
): CollectionDetailRow[] {
  if (!skill) {
    return [{ text: t('browser.selectSkillToView'), muted: true }];
  }
  const badge =
    updatingSkillName === skill.name
      ? ` ${updatingFrame}`
      : updates.has(skill.name)
        ? ' ↑'
        : '';
  const nameText = `${skill.name}${badge}`;
  const title: CollectionDetailRow = collection
    ? {
        text: nameText,
        bold: true,
        ...(updatingSkillName === skill.name ? { primary: true } : {}),
      }
    : {
        label: skill.isReference ? t('common.reference') : t('common.local'),
        text: nameText,
        bold: true,
        ...(updatingSkillName === skill.name ? { primary: true } : {}),
      };
  const rows: CollectionDetailRow[] = [title];
  if (collection) {
    const version = collectionVersionLabel(skill) ?? '--';
    const triggerTags = skill.tags?.length
      ? skill.tags.map((tag) => `[${tag}]`).join(' ')
      : '--';
    const note = skill.note?.trim() || t('common.none');
    // Compact metadata block: no interstitial blanks so fields share one visual group.
    rows.push(
      ...peekFieldRows(
        t('common.source'),
        collectionSourceLabel(skill),
        width,
        1,
        isGitHubSourceUrl(skill.source?.url) ? { field: 'source' } : {}
      ),
      ...peekFieldRows(t('common.version'), version, width, 1),
      ...peekFieldRows(t('common.tags'), triggerTags, width, 2, { field: 'tags' }),
      ...peekFieldRows(t('common.note'), note, width, 2, { field: 'note' }),
      ...(isGitHubSourceUrl(skill.source?.url) ? peekFieldRows(t('import.namespace'), skill.namespace?.name ?? t('common.none'), width, 1, { field: 'namespace' }) : []),
      ...(skill.namespace ? peekFieldRows(t('browser.originalSkillName'), skill.namespace.originalName, width, 1) : [])
    );
  } else {
    // Project / global: location + whether this path is already in the collection (realpath).
    rows.push(
      ...peekFieldRows(t('common.location'), skill.path, width, 2),
      ...peekFieldRows(
        t('common.collectionStatus'),
        skill.fromCollection ? t('browser.inCollection') : t('browser.notInCollection'),
        width,
        1
      )
    );
  }
  // One blank before description; description is secondary and length-variable.
  // 不要用空行撑内容到视口底；底部留给「复制路径」按钮。
  const descriptionBudget = Math.max(2, Math.floor(viewportHeight * 0.35));
  return pinPeekAction(
    [
      ...rows,
      { text: '' },
      ...peekFieldRows(t('common.description'), skill.description || t('common.noDescription'), width, descriptionBudget, {
        mutedValue: true,
      }),
    ],
    {
      action: true,
      chips: peekActionChips(collection, collection ? skill.source : undefined),
    },
    viewportHeight
  );
}

export function visibleAgentGroups(groups: SkillGroup[]): SkillGroup[] {
  return groups.filter((group) => group.skills.length > 0);
}
