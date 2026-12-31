import type { ReactNode } from 'react';
import type {
  PluginInstallReviewOptions,
  PluginScope,
} from '../../domain/plugin/index.js';
import { scanContext } from '../../domain/plugin/index.js';
import { t } from '../../i18n/index.js';
import { DestinationReview } from '../install/destination-review.js';
import { Layer } from '../overlay/static.js';
import { labeledPluginInstallTargets } from './format.js';

export interface PluginInstallReviewResult {
  confirmed: boolean;
  destination: PluginScope;
  agents: string[];
}

export function promptPluginInstallReview(
  names: string[],
  options: PluginInstallReviewOptions,
): Promise<{ destination: PluginScope; agents: string[] } | undefined> {
  return Layer.open<{ destination: PluginScope; agents: string[] } | undefined>({
    footerItems: [
      { key: '↑↓', label: t('common.move') },
      { key: 'Space', label: t('common.select') },
      { key: 'Enter', label: t('common.confirm') },
      { key: '←', label: t('common.back') },
      { key: 'Esc', label: t('common.cancel') },
    ],
    content: (close) => (
      <PluginInstallReview
        names={names}
        targets={labeledPluginInstallTargets(options.targets, scanContext())}
        defaultProjectAgents={options.defaultProjectAgents}
        defaultGlobalAgents={options.defaultGlobalAgents}
        onSubmit={(result) =>
          close(
            result.confirmed
              ? { destination: result.destination, agents: result.agents }
              : undefined,
          )
        }
      />
    ),
  });
}

export function PluginInstallReview({
  names,
  targets,
  defaultProjectAgents,
  defaultGlobalAgents,
  onSubmit,
}: {
  names: string[];
  targets: { value: string; projectLabel?: string; globalLabel?: string }[];
  defaultProjectAgents: string[];
  defaultGlobalAgents: string[];
  onSubmit: (result: PluginInstallReviewResult) => void;
}): ReactNode {
  return (
    <DestinationReview
      title={t('plugin.installTitle')}
      itemLine={t('plugin.pluginLine', { names: names.join(', ') })}
      targetsTabLabel={t('plugin.targetsTab')}
      targetsConfirmLine={(labels) => t('plugin.targetsLine', { value: labels })}
      targets={targets}
      defaultProjectAgents={defaultProjectAgents}
      defaultGlobalAgents={defaultGlobalAgents}
      onSubmit={(result) =>
        onSubmit({
          confirmed: result.confirmed,
          destination: result.destination,
          agents: result.agents,
        })
      }
    />
  );
}
