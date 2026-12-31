import { useApp, useStdout } from '../tui/index.js';
import { useInput } from '../components/use-input.js';
import { useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from 'react';
import type { CollectedPlugin, PluginLocationEntry } from '../../domain/plugin/index.js';
import { t } from '../../i18n/index.js';
import { Tabs } from '../components/termcn.js';
import { MoreActionsPanel } from '../components/more-actions-panel.js';
import { isReturn } from '../components/text.js';
import { useModal, useOverlayBusy } from '../overlay/host.js';
import { ShortcutHelpPanel } from '../browser/shortcut-help.js';
import { AgentTabs, BrowseHomePane, BrowseListPane } from '../browser/panes.js';
import type { BrowserFocus, BrowserTab } from '../browser/types.js';
import {
  TAG_FILTER_ALL,
  browseListColumnLines,
  untaggedLabel,
} from '../browser/format.js';
import {
  applyBrowseSessionPatch,
  browseSessionClickDetail,
  browseSessionClickList,
  browseSessionClickTag,
  browseSessionScrollList,
  reduceBrowseSessionKey,
  useBrowseSessionEffects,
  type BrowseSessionNav,
  type BrowseSessionPatch,
} from '../browser/browse-session.js';
import { wrapAgent } from '../browser/browse-nav.js';
import {
  browserFrameDimensions,
  compactLayout,
  masterDetailLayout,
  masterDetailViewportHeight,
  masterDetailWidths,
} from '../browser/layout.js';
import {
  computePluginBrowseCapabilities,
  selectedOrCurrent,
  type PluginFooterSnapshot,
} from './browse-capabilities.js';
import {
  collectedListItem,
  collectedTagOptions,
  collectionKey,
  filterCollectedPlugins,
  filterPluginLocations,
  groupLocationsByAgent,
  locationKey,
  locationListItem,
  locationTagOptions,
  pluginCollectionDetailRows,
  pluginDetailEditableFields,
  pluginLocationDetailRows,
  pluginPeekCurrent,
  pluginShortcutHelpSections,
} from './format.js';
import type { PluginBrowserData } from './index.js';

const EMPTY_LOCATIONS: PluginLocationEntry[] = [];

export function PluginBrowser({
  data,
  onCapabilities,
  onInstall,
  onUpdate,
  onDelete,
  onCollect,
  onImportExternal,
  onTags,
  onNote,
  onRenameTag,
  filterOpen,
  query,
  onOpenFilter,
}: {
  data: PluginBrowserData;
  onCapabilities: (snapshot: PluginFooterSnapshot) => void;
  onInstall: (plugins: CollectedPlugin[]) => Promise<void>;
  onUpdate: (plugins: CollectedPlugin[]) => Promise<void>;
  onDelete: (target: {
    collection?: CollectedPlugin[];
    locations?: PluginLocationEntry[];
  }) => Promise<void>;
  onCollect: (entries: PluginLocationEntry[]) => Promise<void>;
  onImportExternal: (source: 'local' | 'git') => Promise<boolean>;
  onTags: (plugin: CollectedPlugin) => Promise<void>;
  onNote: (plugin: CollectedPlugin) => Promise<void>;
  onRenameTag: (oldTag?: string) => Promise<string | undefined>;
  filterOpen: boolean;
  query: string;
  onOpenFilter: () => void;
}): ReactNode {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const modal = useModal();
  const overlayBusy = useOverlayBusy();
  const [nav, setNavState] = useState<BrowseSessionNav>({
    tab: 'collection',
    focus: 'list',
    agent: '',
    cursor: 0,
  });
  const navRef = useRef(nav);
  const setNav = (value: SetStateAction<BrowseSessionNav>): void => {
    setNavState((current) => {
      const next = typeof value === 'function' ? value(current) : value;
      navRef.current = next;
      return next;
    });
  };
  const tab = nav.tab;
  const focus = nav.focus;
  const agent = nav.agent;
  const cursor = nav.cursor;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tagFilter, setTagFilter] = useState(TAG_FILTER_ALL);
  const [tagCursor, setTagCursor] = useState(0);
  const tagCursorRef = useRef(0);
  tagCursorRef.current = tagCursor;
  const [detailFieldIndex, setDetailFieldIndex] = useState(0);
  const detailFieldIndexRef = useRef(0);

  const setTab = (value: BrowserTab): void => {
    setNav((current) => ({ ...current, tab: value }));
  };
  const setFocus = (value: BrowserFocus): void => {
    setNav((current) => ({ ...current, focus: value }));
  };
  const setAgent = (value: string): void => {
    setNav((current) => ({ ...current, agent: value }));
  };
  const setCursor = (value: SetStateAction<number>): void => {
    setNav((current) => {
      const nextCursor = typeof value === 'function' ? value(current.cursor) : value;
      cursorRef.current = nextCursor;
      return { ...current, cursor: nextCursor };
    });
  };

  const projectGroups = useMemo(() => groupLocationsByAgent(data.project), [data.project]);
  const globalGroups = useMemo(() => groupLocationsByAgent(data.global), [data.global]);
  const currentAgentGroups =
    tab === 'project' ? projectGroups : tab === 'global' ? globalGroups : [];
  const agentNames = currentAgentGroups.map((group) => group.agent);
  const activeAgent = agentNames.includes(agent) ? agent : agentNames[0] ?? '';
  const currentLocations =
    currentAgentGroups.find((group) => group.agent === activeAgent)?.entries ?? EMPTY_LOCATIONS;
  const visibleCollected = useMemo(
    () => filterCollectedPlugins(data.collection, tagFilter, query),
    [data.collection, tagFilter, query]
  );
  const visibleLocations = useMemo(
    () => filterPluginLocations(currentLocations, query),
    [currentLocations, query]
  );
  const listItems = useMemo(
    () =>
      tab === 'collection'
        ? visibleCollected.map(collectedListItem)
        : visibleLocations.map((entry) => locationListItem(entry, data.ctx)),
    [tab, visibleCollected, visibleLocations, data.ctx]
  );
  const listCount = listItems.length;
  const currentCollected = tab === 'collection' ? visibleCollected[cursor] : undefined;
  const currentLocation = tab !== 'collection' ? visibleLocations[cursor] : undefined;
  const peekCollected = pluginPeekCurrent(focus, currentCollected);
  const peekLocation = pluginPeekCurrent(focus, currentLocation);
  const detailFields = pluginDetailEditableFields(tab === 'collection');
  const activeDetailField =
    focus === 'detail' && detailFields.length
      ? detailFields[Math.max(0, Math.min(detailFieldIndex, detailFields.length - 1))]
      : undefined;
  const selectedCollected = selectedOrCurrent(
    visibleCollected.filter((item) => selected.has(collectionKey(item))),
    currentCollected
  );
  const selectedLocations = selectedOrCurrent(
    visibleLocations.filter((entry) => selected.has(locationKey(entry))),
    currentLocation
  );
  const selectedImportable = selectedLocations.filter((entry) => !entry.collected);
  const useBrowseHome = masterDetailLayout(stdout.columns, stdout.rows);
  const useCompact = compactLayout(stdout.columns, stdout.rows);
  const tagOptions = useMemo(
    () =>
      tab === 'collection'
        ? collectedTagOptions(data.collection)
        : locationTagOptions(visibleLocations),
    [tab, data.collection, visibleLocations]
  );
  const collectionTags = useMemo(
    () => new Set(data.collection.flatMap((entry) => entry.tags)),
    [data.collection]
  );
  const hasRenameableCollectionTags = [...collectionTags].some(
    (tag) => tag !== untaggedLabel()
  );

  useBrowseSessionEffects({
    tab,
    agent: activeAgent,
    focus,
    cursor,
    listLength: listCount,
    tagFilter,
    tagOptions,
    hasAgents: agentNames.length > 0,
    masterDetail: useBrowseHome,
    currentIsItem: Boolean(listItems[cursor]),
    setFocus,
    setCursor,
    setSelected,
    setTagFilter,
    setTagCursor,
  });

  useEffect(() => {
    if (!detailFields.length) return;
    if (detailFieldIndex >= detailFields.length) {
      detailFieldIndexRef.current = detailFields.length - 1;
      setDetailFieldIndex(detailFields.length - 1);
    }
  }, [detailFields.length, detailFieldIndex]);

  const applySession = (patch: BrowseSessionPatch<BrowseSessionNav>): void => {
    applyBrowseSessionPatch(patch, {
      setNav,
      setTagFilter,
      setTagCursor,
      setSelected,
      setDetailFieldIndex,
      tagCursorRef,
      detailFieldIndexRef,
      cursorRef,
    });
  };

  const footerSnapshot = computePluginBrowseCapabilities({
    tab,
    focus,
    masterDetail: useBrowseHome,
    selectionCount: selected.size,
    currentIsItem: Boolean(listItems[cursor]),
    canDelete: selectedCollected.length + selectedLocations.length > 0,
    canImport: tab !== 'collection' && selectedImportable.length > 0,
    canUpdate: tab === 'collection' && selectedCollected.length > 0,
    canTag: tab === 'collection' && Boolean(currentCollected),
    canRenameTag:
      tab === 'collection' &&
      ((useBrowseHome &&
        focus === 'tags' &&
        tagOptions[tagCursor]?.key !== untaggedLabel() &&
        collectionTags.has(tagOptions[tagCursor]?.key ?? '')) ||
        (!useBrowseHome && focus === 'list' && hasRenameableCollectionTags)),
    ...(activeDetailField ? { detailField: activeDetailField } : {}),
  });
  const browseKey = JSON.stringify(footerSnapshot);
  useEffect(() => {
    onCapabilities(footerSnapshot);
  }, [browseKey, onCapabilities]);

  const frame = browserFrameDimensions({
    rows: stdout.rows,
    columns: stdout.columns,
    projectRows: data.project.length,
    globalRows: data.global.length,
    collectionRows: data.collection.length,
    hasProjectAgents: projectGroups.length > 0,
    hasGlobalAgents: globalGroups.length > 0,
  });
  const masterDetailColumns = masterDetailWidths(
    Math.max(40, frame.frameWidth - 2),
    useBrowseHome
  );
  const browseViewportHeight = (withAgents: boolean): number =>
    useBrowseHome
      ? masterDetailViewportHeight(stdout.rows, 1 + 2 + 3 + (withAgents ? 1 : 0))
      : Math.max(useCompact ? 1 : 3, frame.frameHeight - (withAgents ? 3 : 2));
  const tabBodyMinHeight = useBrowseHome
    ? Math.max(8, (stdout.rows ?? 24) - 2)
    : frame.frameHeight - 1;

  useInput(
    (input, key) => {
      if (key.escape || input === 'q') {
        exit();
        return;
      }
      if (input === '?') {
        void modal.open({
          footerItems: [
            { key: '↑↓', label: t('common.move') },
            { key: 'e', label: t('common.expand') },
            { key: 'Esc', label: t('common.close') },
          ],
          content: (close) => (
            <ShortcutHelpPanel
              onClose={() => close(undefined)}
              maxBodyRows={14}
              sections={pluginShortcutHelpSections()}
            />
          ),
        });
        return;
      }
      if (input === '/') {
        onOpenFilter();
        return;
      }
      const live = navRef.current;
      if (input === '[' || input === ']') {
        const next = wrapAgent(
          agentNames,
          activeAgent || agentNames[0] || '',
          input === ']' ? 1 : -1
        );
        if (next) {
          setAgent(next);
          setCursor(0);
          setFocus('agents');
        }
        return;
      }
      if (
        isReturn(input, key.return) &&
        live.focus === 'list' &&
        tab === 'collection' &&
        selectedCollected.length
      ) {
        void onInstall(selectedCollected);
        return;
      }
      const currentId = listItems[live.cursor]?.id;
      if (input === 'r' && tab === 'collection') {
        const oldTag =
          useBrowseHome && live.focus === 'tags'
            ? tagOptions[tagCursorRef.current]?.key
            : undefined;
        const canRename = oldTag
          ? oldTag !== untaggedLabel() && collectionTags.has(oldTag)
          : !useBrowseHome && live.focus === 'list' && hasRenameableCollectionTags;
        if (canRename) {
          void onRenameTag(oldTag).then((newTag) => {
            if (newTag && oldTag && tagFilter === oldTag) setTagFilter(newTag);
          });
        }
        return;
      }
      const session = reduceBrowseSessionKey(
        {
          nav: live,
          tagFilter,
          tagCursor: tagCursorRef.current,
          selected,
          detailFieldIndex: detailFieldIndexRef.current,
        },
        input,
        key,
        {
          hasAgents: agentNames.length > 0,
          masterDetail: useBrowseHome,
          projectAgentNames: projectGroups.map((group) => group.agent),
          globalAgentNames: globalGroups.map((group) => group.agent),
          tagOptions,
          listLength: listItems.length,
          currentItemIds: currentId ? [currentId] : [],
          currentIsItem: Boolean(currentId),
          allowNarrowGroupJump: false,
          detailFieldCount: detailFields.length,
          detailEntryFieldIndex: 0,
        }
      );
      if (session.handled) {
        applySession(session.patch);
        return;
      }
      if (live.focus === 'detail') {
        if (!currentCollected) return;
        const field = detailFields[detailFieldIndexRef.current];
        if (isReturn(input, key.return) && field) {
          if (field === 'tags') void onTags(currentCollected);
          else if (field === 'note') void onNote(currentCollected);
        }
        if (input === 't') void onTags(currentCollected);
        if (input === 'n') void onNote(currentCollected);
        return;
      }
      if (live.focus !== 'list') return;
      if (input === 'm') {
        void modal
          .open<'local' | 'git' | null>({
            footerItems: [
              { key: 'Enter', label: t('common.confirm') },
              { key: 'Esc', label: t('common.cancel') },
            ],
            content: (close) => (
              <MoreActionsPanel
                items={[
                  { id: 'local', label: t('plugin.importLocal') },
                  { id: 'git', label: t('plugin.importGit') },
                ]}
                onSelect={(id) => close(id)}
                onCancel={() => close(null)}
              />
            ),
          })
          .then((source) => {
            if (!source) return;
            void onImportExternal(source).then((imported) => {
              if (!imported) return;
              setTagFilter(TAG_FILTER_ALL);
              setTagCursor(0);
              setSelected(new Set());
              setNav({ tab: 'collection', focus: 'list', agent: '', cursor: 0 });
            });
          });
        return;
      }
      if (input === 'i' && tab !== 'collection' && selectedImportable.length) {
        void onCollect(selectedImportable);
        return;
      }
      if (input === 'd') {
        if (tab === 'collection') {
          if (selectedCollected.length) void onDelete({ collection: selectedCollected });
        } else if (selectedLocations.length) {
          void onDelete({ locations: selectedLocations });
        }
        return;
      }
      if (input === 'u' && tab === 'collection' && selectedCollected.length) {
        void onUpdate(selectedCollected);
        return;
      }
      if (input === 't' && currentCollected) {
        void onTags(currentCollected);
        return;
      }
      if (input === 'n' && currentCollected) {
        void onNote(currentCollected);
      }
    },
    { isActive: !overlayBusy && !filterOpen }
  );

  const renderBrowsePane = (viewportHeight: number, collection: boolean): ReactNode => {
    if (useBrowseHome) {
      const { tagWidth, listWidth, peekWidth } = masterDetailColumns;
      const {
        lines: listLines,
        skillOffset,
        activeLineIndexes: listActiveLineIndexes,
        selectedLineIndexes: listSelectedLineIndexes,
      } = browseListColumnLines(
        listItems,
        cursor,
        focus === 'list',
        listWidth,
        viewportHeight,
        selected,
        t('plugin.empty')
      );
      const locationCount = peekCollected
        ? [...data.project, ...data.global].filter(
            (entry) => entry.plugin === peekCollected.name
          ).length
        : 0;
      const detailRows = collection
        ? pluginCollectionDetailRows(peekCollected, locationCount, peekWidth, viewportHeight)
        : pluginLocationDetailRows(peekLocation, data.ctx, peekWidth, viewportHeight);
      return (
        <BrowseHomePane
          tagOptions={tagOptions}
          tagCursor={tagCursor}
          listLines={listLines}
          skillOffset={skillOffset}
          listLength={listItems.length}
          {...(listActiveLineIndexes ? { listActiveLineIndexes } : {})}
          {...(listSelectedLineIndexes ? { listSelectedLineIndexes } : {})}
          detailRows={detailRows}
          {...(activeDetailField ? { detailActiveField: activeDetailField } : {})}
          tagWidth={tagWidth}
          listWidth={listWidth}
          peekWidth={peekWidth}
          viewportHeight={viewportHeight}
          tagActive={focus === 'tags'}
          listActive={focus === 'list'}
          detailActive={focus === 'detail'}
          listTitle={t('common.plugin')}
          emptyPeekHint={t('plugin.selectToView')}
          onTagIndex={(index) => {
            const patch = browseSessionClickTag(navRef.current, tagOptions, index);
            if (patch) applySession(patch);
          }}
          onListIndex={(index) => applySession(browseSessionClickList(navRef.current, index))}
          onDetailLine={(visibleIndex) => {
            const row = detailRows[visibleIndex];
            if (!row?.field) return;
            const index = detailFields.indexOf(row.field);
            if (index < 0) return;
            applySession(browseSessionClickDetail(navRef.current, index));
          }}
          onListScroll={(delta) =>
            applySession(browseSessionScrollList(navRef.current, delta, listItems.length))
          }
        />
      );
    }
    return (
      <BrowseListPane
        items={listItems}
        cursor={cursor}
        isActive={focus === 'list'}
        selected={selected}
        compact={useCompact}
        viewportHeight={viewportHeight}
        emptyLabel={t('plugin.empty')}
        onRowClick={(index) => applySession(browseSessionClickList(navRef.current, index))}
        onCursorDelta={(delta) =>
          applySession(browseSessionScrollList(navRef.current, delta, listItems.length))
        }
      />
    );
  };

  const tabs = [
    {
      key: 'project',
      label: t('browser.tabProject', { count: data.project.length }),
      content: (
        <box flexDirection="column" minHeight={tabBodyMinHeight}>
          <AgentTabs
            groups={projectGroups.map((group) => ({
              agent: group.agent,
              count: group.entries.length,
            }))}
            agent={tab === 'project' ? activeAgent : projectGroups[0]?.agent ?? ''}
            focused={!overlayBusy && !filterOpen && focus === 'agents'}
            onSelect={(name) => {
              setAgent(name);
              setCursor(0);
              setFocus('agents');
            }}
          />
          {renderBrowsePane(browseViewportHeight(true), false)}
        </box>
      ),
    },
    {
      key: 'global',
      label: t('browser.tabGlobal', { count: data.global.length }),
      content: (
        <box flexDirection="column" minHeight={tabBodyMinHeight}>
          <AgentTabs
            groups={globalGroups.map((group) => ({
              agent: group.agent,
              count: group.entries.length,
            }))}
            agent={tab === 'global' ? activeAgent : globalGroups[0]?.agent ?? ''}
            focused={!overlayBusy && !filterOpen && focus === 'agents'}
            onSelect={(name) => {
              setAgent(name);
              setCursor(0);
              setFocus('agents');
            }}
          />
          {renderBrowsePane(browseViewportHeight(true), false)}
        </box>
      ),
    },
    {
      key: 'collection',
      label: t('browser.tabCollection', { count: data.collection.length }),
      content: (
        <box flexDirection="column" minHeight={tabBodyMinHeight}>
          {renderBrowsePane(browseViewportHeight(false), true)}
        </box>
      ),
    },
  ];

  return (
    <box flexDirection="column">
      <Tabs
        tabs={tabs}
        activeTab={tab}
        onTabChange={(key) => {
          setTab(key as BrowserTab);
          setCursor(0);
          setSelected(new Set());
          setFocus('tabs');
        }}
        isActive={!overlayBusy && !filterOpen && focus === 'tabs'}
        enableArrowNav={false}
        focused={!overlayBusy && !filterOpen && focus === 'tabs'}
        width={frame.frameWidth}
        bordered={false}
        chip={useBrowseHome}
      />
    </box>
  );
}
