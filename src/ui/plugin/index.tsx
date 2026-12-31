import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  collectInstalledPlugin,
  editCollectedPlugin,
  importGitPlugin,
  importLocalPlugin,
  installCollectedPlugin,
  listCollectedPlugins,
  listPluginLocations,
  pluginInstallReviewOptions,
  removeCollectedPlugin,
  renamePluginTag,
  scanContext,
  uninstallPlugin,
  updateCollectedPlugin,
  type CollectedPlugin,
  type PluginInstallContext,
  type PluginLocationEntry,
} from '../../domain/plugin/index.js';
import { formatErrorWithLog, t } from '../../i18n/index.js';
import { Modal } from '../overlay/static.js';
import { AppShell } from '../shell/app-shell.js';
import { startApp } from '../shell/run.js';
import { InterruptError } from '../shell/terminal.js';
import { useApp } from '../tui/index.js';
import { promptTagRename, promptTags, promptText } from '../prompts/present.js';
import type { PluginFooterSnapshot } from './browse-capabilities.js';
import { PluginBrowser } from './browser.js';
import { PluginShellFooter } from './footer.js';
import { pluginAgentLabel } from './format.js';
import { promptPluginInstallReview } from './install-review.js';

export interface PluginBrowserData {
  ctx: PluginInstallContext;
  collection: CollectedPlugin[];
  project: PluginLocationEntry[];
  global: PluginLocationEntry[];
}

async function loadPluginData(): Promise<PluginBrowserData> {
  const ctx = scanContext();
  const [collection, project, global] = await Promise.all([
    listCollectedPlugins(),
    listPluginLocations('project', ctx),
    listPluginLocations('global', ctx),
  ]);
  return { ctx, collection, project, global };
}

export async function runPluginBrowserApp(): Promise<void> {
  const data = await loadPluginData();
  const app = await startApp(<PluginApp initial={data} />, { alternateScreen: true });
  await app.waitUntilExit();
}

function PluginApp({ initial }: { initial: PluginBrowserData }): ReactNode {
  const { exit } = useApp();
  const handleCtrlC = useCallback(() => {
    exit(new InterruptError());
  }, [exit]);
  const [data, setData] = useState(initial);
  const [snapshot, setSnapshot] = useState<PluginFooterSnapshot | null>(null);
  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState('');
  const [queryBefore, setQueryBefore] = useState('');
  const [status, setStatus] = useState<{ kind: 'normal' | 'error'; text: string } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    setData(await loadPluginData());
  }, []);
  const onCapabilities = useCallback((next: PluginFooterSnapshot) => {
    setSnapshot((current) =>
      current && JSON.stringify(current) === JSON.stringify(next) ? current : next
    );
  }, []);
  const flash = useCallback((text: string, kind: 'normal' | 'error' = 'normal') => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setStatus({ kind, text });
    flashTimer.current = setTimeout(() => {
      flashTimer.current = null;
      setStatus(null);
    }, 3500);
  }, []);
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    []
  );

  const install = async (plugins: CollectedPlugin[]): Promise<void> => {
    if (!plugins.length) return;
    try {
      const options = await pluginInstallReviewOptions(data.ctx);
      if (!options.targets.length) {
        flash(t('plugin.noWritableAgents'), 'error');
        return;
      }
      const review = await promptPluginInstallReview(
        plugins.map((plugin) => plugin.name),
        options,
      );
      if (!review) return;
      let committed = 0;
      let unchanged = 0;
      for (const plugin of plugins) {
        for (const agent of review.agents) {
          let result = await installCollectedPlugin(
            plugin,
            { agent, scope: review.destination },
            data.ctx,
            false,
          );
          if (result.status === 'conflict') {
            const replace = await Modal.confirm({
              title: t('common.confirm'),
              message: t('plugin.replaceTargetConfirm', { name: plugin.name, agent }),
              defaultValue: false,
            });
            if (!replace) continue;
            result = await installCollectedPlugin(
              plugin,
              { agent, scope: review.destination },
              data.ctx,
              true,
            );
          }
          if (result.status === 'committed') committed += 1;
          else if (result.status === 'unchanged') unchanged += 1;
        }
      }
      await reload();
      flash(t('plugin.installResult', { committed, unchanged }));
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const update = async (plugins: CollectedPlugin[]): Promise<void> => {
    if (!plugins.length) return;
    try {
      let updated = 0;
      let unchanged = 0;
      for (const plugin of plugins) {
        const result = await updateCollectedPlugin(plugin.name, data.ctx);
        if (result === 'updated') updated += 1;
        else unchanged += 1;
      }
      await reload();
      flash(t('plugin.updateResult', { updated, unchanged }));
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const removeTarget = async (target: {
    collection?: CollectedPlugin[];
    locations?: PluginLocationEntry[];
  }): Promise<void> => {
    try {
      if (target.collection?.length) {
        let removed = 0;
        for (const plugin of target.collection) {
          const ok = await Modal.confirm({
            title: t('common.confirm'),
            message: t('plugin.deleteCollectionConfirm', { name: plugin.name }),
            defaultValue: false,
          });
          if (!ok) continue;
          await removeCollectedPlugin(plugin.name);
          removed += 1;
        }
        await reload();
        if (removed) flash(t('plugin.removeResult', { count: removed }));
      }
      if (target.locations?.length) {
        let removed = 0;
        for (const entry of target.locations) {
          const ok = await Modal.confirm({
            title: t('common.confirm'),
            message: t('plugin.uninstallConfirm', {
              name: entry.plugin,
              agent: pluginAgentLabel(entry.agent),
              scope: entry.scope === 'project' ? t('common.project') : t('common.global'),
            }),
            defaultValue: false,
          });
          if (!ok) continue;
          await uninstallPlugin(entry, data.ctx);
          removed += 1;
        }
        await reload();
        if (removed) flash(t('plugin.uninstallResult', { count: removed }));
      }
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const importPlugin = async (source: 'local' | 'git'): Promise<boolean> => {
    try {
      let imported: { status: string; name: string };
      if (source === 'local') {
        const path = await promptText(t('plugin.localPrompt'), '.');
        if (path === undefined || !path.trim()) return false;
        setStatus({ kind: 'normal', text: t('plugin.importing') });
        try {
          imported = await importLocalPlugin(path.trim());
        } catch (error) {
          if (!(await confirmCollectionReplace(error, path.trim()))) throw error;
          imported = await importLocalPlugin(path.trim(), { allowReplace: true });
        }
      } else {
        const git = await promptText(t('plugin.gitPrompt'));
        if (!git?.trim()) return false;
        const path = await promptText(t('plugin.gitPathPrompt'), '.');
        if (path === undefined) return false;
        setStatus({ kind: 'normal', text: t('plugin.importing') });
        try {
          imported = await importGitPlugin(git.trim(), path.trim() || '.');
        } catch (error) {
          if (!(await confirmCollectionReplace(error, git.trim()))) throw error;
          imported = await importGitPlugin(git.trim(), path.trim() || '.', {
            allowReplace: true,
          });
        }
      }
      await reload();
      flash(
        imported.status === 'unchanged'
          ? t('plugin.alreadyCollected', { name: imported.name })
          : t('plugin.imported', { name: imported.name }),
      );
      return true;
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
      return false;
    }
  };

  const collectLocations = async (entries: PluginLocationEntry[]): Promise<void> => {
    if (!entries.length) return;
    try {
      let collected = 0;
      let unchanged = 0;
      for (const entry of entries) {
        let result: { status: 'imported' | 'unchanged' };
        try {
          result = await collectInstalledPlugin(entry, data.ctx);
        } catch (error) {
          if (!(await confirmCollectionReplace(error, entry.path))) throw error;
          result = await collectInstalledPlugin(entry, data.ctx, { allowReplace: true });
        }
        if (result.status === 'imported') collected += 1;
        else unchanged += 1;
      }
      await reload();
      flash(t('plugin.collectResult', { collected, unchanged }));
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const editTags = async (plugin: CollectedPlugin): Promise<void> => {
    const known = [...new Set(data.collection.flatMap((entry) => entry.tags))];
    const tags = await promptTags(known, plugin.tags, t('common.tags'));
    if (!tags) return;
    try {
      await editCollectedPlugin(plugin.name, { tags });
      await reload();
      flash(t('plugin.tagsSaved', { name: plugin.name }));
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const editNote = async (plugin: CollectedPlugin): Promise<void> => {
    const note = await promptText(t('common.note'), plugin.note);
    if (note === undefined) return;
    try {
      await editCollectedPlugin(plugin.name, { note });
      await reload();
      flash(t('plugin.noteSaved', { name: plugin.name }));
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
    }
  };

  const renameTag = async (selectedTag?: string): Promise<string | undefined> => {
    const tags = [...new Set(data.collection.flatMap((entry) => entry.tags))]
      .filter((tag) => tag !== t('common.untagged'))
      .sort((left, right) => left.localeCompare(right));
    const input = await promptTagRename(tags, selectedTag);
    if (!input) return undefined;
    const nextTag = input.newTag.trim();
    if (nextTag === input.oldTag) {
      flash(t('cmd.tagUnchanged'));
      return undefined;
    }
    try {
      const count = await renamePluginTag(input.oldTag, nextTag);
      await reload();
      if (!count) {
        flash(t('cmd.tagNotFound'), 'error');
        return undefined;
      }
      flash(t('plugin.renamedTag', { count }));
      return nextTag;
    } catch (error) {
      flash(await formatErrorWithLog(error), 'error');
      return undefined;
    }
  };

  return (
    <AppShell
      cancelOnEscape={false}
      onCtrlC={handleCtrlC}
      bottomBar={
        <PluginShellFooter
          snapshot={snapshot}
          filterOpen={filterOpen}
          filterDraft={filterDraft}
          status={status}
          onFilterChange={(draft) => {
            setFilterDraft(draft);
            setQuery(draft);
          }}
          onFilterCancel={() => {
            setFilterOpen(false);
            setFilterDraft('');
            setQuery(queryBefore);
          }}
          onFilterSubmit={(value) => {
            setFilterOpen(false);
            setQuery(value);
            setFilterDraft(value);
          }}
        />
      }
    >
      <PluginBrowser
        data={data}
        query={query}
        filterOpen={filterOpen}
        onOpenFilter={() => {
          setQueryBefore(query);
          setFilterDraft(query);
          setFilterOpen(true);
        }}
        onCapabilities={onCapabilities}
        onInstall={install}
        onUpdate={update}
        onDelete={removeTarget}
        onCollect={collectLocations}
        onImportExternal={importPlugin}
        onTags={editTags}
        onNote={editNote}
        onRenameTag={renameTag}
      />
    </AppShell>
  );
}

async function confirmCollectionReplace(
  error: unknown,
  source: string,
): Promise<boolean> {
  if ((error as { code?: string }).code !== 'conflict.sameName') return false;
  return Modal.confirm({
    title: t('common.confirm'),
    message: t('plugin.replaceCollectionConfirm', { source }),
    defaultValue: false,
  });
}
