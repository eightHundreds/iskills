import type { ReactNode } from 'react';
import { useStdout } from '../tui/index.js';
import { PointerSurface } from '../components/mouse/index.js';
import { TextInput } from '../components/text-input.js';
import { resolveFooter } from '../footer/resolve-footer.js';
import type { FooterItem } from '../footer/types.js';
import { useOverlayFooterItems } from '../overlay/host.js';
import { Modal } from '../overlay/static.js';
import { FooterPaint } from '../shell/footer.js';
import { t } from '../../i18n/index.js';
import type { PluginFooterSnapshot } from './browse-capabilities.js';

export function PluginShellFooter({
  snapshot,
  filterOpen,
  filterDraft,
  status,
  onFilterChange,
  onFilterCancel,
  onFilterSubmit,
}: {
  snapshot: PluginFooterSnapshot | null;
  filterOpen: boolean;
  filterDraft: string;
  status: { kind: 'normal' | 'error'; text: string } | null;
  onFilterChange: (draft: string) => void;
  onFilterCancel: () => void;
  onFilterSubmit: (value: string) => void;
}): ReactNode {
  const overlayItems = useOverlayFooterItems();
  const { stdout } = useStdout();
  const columns = stdout.columns ?? 80;
  const view = resolveFooter({
    overlayItems,
    suppressed: false,
    filterOpen,
    filterDraft,
    working: null,
    browse: filterOpen || overlayItems ? null : snapshot?.browse ?? null,
    extraListItems: snapshot?.extraListItems ?? [],
    extraDetailItems: snapshot?.extraDetailItems ?? [],
    status,
    updateCheck: null,
    columns,
  });

  if (view.mode === 'input') {
    return (
      <PointerSurface id="filter">
        <TextInput
          variant="inline"
          label={view.label}
          initialValue={view.value}
          onChange={onFilterChange}
          onCancel={onFilterCancel}
          onSubmit={onFilterSubmit}
        />
      </PointerSurface>
    );
  }

  return (
    <FooterPaint
      view={view}
      onStatusAction={(action) => {
        if (action === 'error' && status?.text) {
          void Modal.info({
            title: t('footer.errorTitle'),
            content: [status.text],
          });
        }
      }}
    />
  );
}

export type { FooterItem };
