import type { DetailFieldId } from '../browser/types.js';
import type { FooterBrowseCapabilities, FooterItem } from '../footer/types.js';

export interface PluginFooterSnapshot {
  browse: FooterBrowseCapabilities;
  extraListItems: FooterItem[];
  extraDetailItems: FooterItem[];
}

export function computePluginBrowseCapabilities(input: {
  tab: 'project' | 'global' | 'collection';
  focus: FooterBrowseCapabilities['focus'];
  masterDetail: boolean;
  selectionCount: number;
  currentIsItem: boolean;
  canDelete: boolean;
  canImport: boolean;
  canUpdate: boolean;
  canTag: boolean;
  canRenameTag?: boolean;
  detailField?: DetailFieldId;
}): PluginFooterSnapshot {
  const enterAction = input.tab === 'collection' && input.currentIsItem ? 'install' : null;
  const detailEnterAction: FooterBrowseCapabilities['detailEnterAction'] =
    input.focus === 'detail' && input.tab === 'collection' && input.detailField
      ? 'edit'
      : null;
  return {
    browse: {
      focus: input.focus,
      canDelete: input.focus === 'list' && input.canDelete,
      deleteLabel: input.tab === 'collection' ? 'delete' : 'uninstall',
      enterAction,
      canTag: input.tab === 'collection' && input.canTag,
      canRenameTag: input.tab === 'collection' && input.canRenameTag === true,
      canImport: input.focus === 'list' && input.canImport,
      canMaterialize: false,
      canMore: input.focus === 'list',
      updateCount: input.tab === 'collection' && input.canUpdate ? 1 : 0,
      updateIsSelection: false,
      selectionCount: input.selectionCount,
      canFocusDetail:
        input.focus === 'list' &&
        input.masterDetail &&
        input.tab === 'collection' &&
        input.currentIsItem,
      detailEnterAction,
      canJumpTag: false,
    },
    extraListItems: [],
    extraDetailItems: [],
  };
}

export function selectedOrCurrent<T>(selected: T[], current: T | undefined): T[] {
  if (selected.length) return selected;
  return current ? [current] : [];
}
