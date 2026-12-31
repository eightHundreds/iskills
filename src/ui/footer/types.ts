/** Presentation-only footer item (no domain fields). */
export interface FooterItem {
  /** Key label; omit for meta text like selection count. */
  key?: string;
  label: string;
}

export type FooterStatusKind = 'normal' | 'error' | 'progress';

/** Right-slot status that can open a panel (health ⚠, truncated error). */
export type FooterStatusAction = 'health' | 'error';

export type FooterView =
  | {
      mode: 'keys';
      items: FooterItem[];
      status?: string;
      statusKind?: FooterStatusKind;
      /** When set, status is a control (click / key opens details). */
      statusAction?: FooterStatusAction;
    }
  | {
      mode: 'input';
      label: string;
      value: string;
    }
  | {
      mode: 'empty';
    };

export type FooterEnterAction = 'add' | 'install' | 'detail' | 'view' | null;

export type FooterBrowseFocus = 'tabs' | 'agents' | 'tags' | 'list' | 'detail';

export interface FooterBrowseCapabilities {
  focus: FooterBrowseFocus;
  canDelete: boolean;
  deleteLabel?: 'delete' | 'uninstall';
  enterAction: FooterEnterAction;
  canTag: boolean;
  canRenameTag?: boolean;
  canImport: boolean;
  canMaterialize: boolean;
  /** Project/global: install selected location skills to other agent roots via m. */
  canInstallToAgents?: boolean;
  /** List: more-actions menu (MCP JSON import, etc.). */
  canMore?: boolean;
  /** 0 = hide update action; >0 shows u 更新 or u 更新(N). */
  updateCount: number;
  /** When updateCount > 0 and selection-based, show (N). */
  updateIsSelection: boolean;
  selectionCount: number;
  /** Master-detail: list can move → into the right detail column. */
  canFocusDetail?: boolean;
  /** Detail-column Enter: edit tags/note/name, open a GitHub source, or sign in. */
  detailEnterAction?: 'edit' | 'open' | 'login' | null;
  /** List: `g` jump to tag when groups exist. */
  canJumpTag?: boolean;
  /** List: `s` sync collection git when available. */
  canSync?: boolean;
}

export interface FooterWorkingState {
  action: 'update' | 'materialize' | 'sync' | 'openSource';
  current: number;
  total: number;
}

export interface FooterStatusState {
  kind: 'normal' | 'error';
  text: string;
}

export interface FooterUpdateCheckState {
  checking: boolean;
  failed: number;
}

export interface FooterHealthState {
  /** Number of sticky health alerts; 0 hides the ⚠ entry. */
  count: number;
}

export interface FooterResolveInput {
  /** modal > layer items when an overlay owns the footer; null if none. */
  overlayItems: FooterItem[] | null;
  /** detail / group-jump / other: suppress browse footer. */
  suppressed: boolean;
  filterOpen: boolean;
  filterDraft: string;
  working: FooterWorkingState | null;
  /** Live bindings during working — typically empty (conservative). */
  workingItems?: FooterItem[];
  browse: FooterBrowseCapabilities | null;
  extraListItems?: FooterItem[];
  extraDetailItems?: FooterItem[];
  status: FooterStatusState | null;
  updateCheck: FooterUpdateCheckState | null;
  /** Sticky health (footer ⚠ N); below action status, above update-check text. */
  health?: FooterHealthState | null;
  /** Terminal columns for truncation; omit to skip. */
  columns?: number;
}
