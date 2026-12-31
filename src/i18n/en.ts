import type { zh } from './zh.js';

/** English catalog — must share the same keys as {@link zh}. */
export const en: { readonly [K in keyof typeof zh]: string } = {
  // ── common ──────────────────────────────────────────────────────────────
  'common.confirm': 'Confirm',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.clear': 'Clear',
  'common.none': 'None',
  'common.noneIndented': '  None',
  'common.help': 'Help',
  'common.quit': 'Quit',
  'common.filter': 'Filter',
  'common.filterLabel': 'Filter: ',
  'common.switch': 'Switch',
  'common.enter': 'Enter',
  'common.back': 'Back',
  'common.move': 'Move',
  'common.edit': 'Edit',
  'common.list': 'List',
  'common.select': 'Select',
  'common.delete': 'Delete',
  'common.add': 'Add',
  'common.detail': 'Detail',
  'common.view': 'View',
  'common.collect': 'Collect',
  'common.install': 'Install',
  'common.uninstall': 'Uninstall',
  'common.import': 'Import',
  'common.openSource': 'Opening source',
  'common.more': 'More',
  'common.tags': 'Tags',
  'common.rename': 'Rename',
  'common.renameTag': 'Rename tag',
  'common.jumpTag': 'Jump',
  'common.sync': 'Sync',
  'common.update': 'Update',
  'common.materialize': 'To copy',
  'common.expand': 'Expand',
  'common.local': 'Local',
  'common.git': 'Git',
  'common.unknown': 'Unknown',
  'common.skill': 'Skill',
  'common.mcp': 'MCP',
  'common.plugin': 'Plugin',
  'common.copy': 'Copy',
  'common.symlink': 'Symlink',
  'common.project': 'Project',
  'common.global': 'Global',
  'common.origin': 'Origin',
  'common.usage': 'Usage',
  'common.dependent': 'Dependent',
  'common.originIndented': '  Origin',
  'common.usageIndented': '  Usage',
  'common.dependentIndented': '  Dependent',
  'common.noDescription': 'No description',
  'common.interrupted': 'Operation interrupted',
  'common.failed': 'Failed: {error}',
  'common.version': 'Version',
  'common.source': 'Source',
  'common.note': 'Note',
  'common.description': 'Description',
  'common.location': 'Location',
  'common.path': 'Path',
  'common.collectionStatus': 'Collection status',
  'common.reference': 'Reference',
  'common.relatedLocations': 'Related locations',
  'common.all': 'All',
  'common.untagged': 'Untagged',
  'common.listSep': ', ',
  'common.itemJoin': '; ',

  // ── collection match ────────────────────────────────────────────────────
  'match.sameSource': 'Collected (same source)',
  'match.conflictingSource': 'Name conflict (different source)',
  'match.unverifiedSource': 'Same name (source unverified)',

  // ── CLI / help ──────────────────────────────────────────────────────────
  'cli.unknownCommand': 'Unknown command: {command}',
  'cli.errorPrefix': 'Error: {message}',
  'cli.logWritten': 'Complete log: {path}',
  'cli.bunStartFailed': 'Failed to start Bun runtime: {message}',
  'cli.mainTtyRequired':
    'The main TUI requires a TTY for stdin and stdout; this terminal is not supported.',
  'cli.configTtyRequired':
    'The config UI requires a TTY for stdin and stdout; this terminal is not supported.',
  'cli.pendingConflicts': 'Warning: {count} pending conflict(s).',
  'cli.searchTtyRequired':
    'Standalone search TUI requires a TTY for stdin and stdout; this terminal is not supported.',
  'help.search': `Usage:
  iskills search [query]

Search skills.sh live and save selections into your collection.

Options:
  --replace          Replace same-name collection entry from a different source
  -h, --help         Show help
`,
  'help.add': `Usage:
  iskills add [skills...] [options]

Add skills from your collection to the current project or agent global dirs.

Options:
  --agent <name>     Limit to agent(s); repeatable ({agents})
  -g, --global       Add to agent global skill directories
  --to <dir>         Target directory
  --copy             Copy instead of symlink
  --replace          Replace existing skills
  -y, --yes          Skip confirmation
  -h, --help         Show help
`,
  'help.create': `Usage:
  iskills create [name]

Create a new skill in the collection and open its directory.

Options:
  --private          Keep the skill out of collection Git
  -h, --help         Show help
`,
  'help.import': `Usage:
  iskills import [path or Git URL] [options]

(Interactive human entry. For non-interactive scripts/Agents, use: iskills skill import)
Import a local path or Git source into your collection.

Options:
  -g, --global       Scan agent global skill directories
  --agent <name>     Limit to agent(s); repeatable ({agents})
  --all              Import every discovered skill
  --replace          Replace same-name skills in the collection
  -y, --yes          Skip confirmation
  --private          Keep imported skills out of collection Git
  -h, --help         Show help
`,
  'help.init': `Usage:
  iskills init [options]

Initialize the collection Git repository and create the first commit.

Options:
  --remote <Git URL>  Set or update origin
  -h, --help         Show help
`,
  'help.config': `Usage:
  iskills config

Open the config UI to set UI language and the collection Git remote.

Options:
  -h, --help         Show help
`,
  'help.mcp': `Usage:
  iskills mcp                       (opens interactive TUI browser when TTY is attached)
  iskills mcp <action> [arguments] [options]  (non-interactive; returns one JSON document)

Actions:
  list                 List collected MCP recipes and secret status
  show <name>          Show a collected MCP recipe and secret status
  locations            List MCP locations, ownership, and opaque selectors
  create <name>        Create collected MCP from recipe input (--input <file|->)
  import               Import from native JSON snippet or existing location (--input, --location)
  add <name...>        Install collected MCPs to agents (--agent, --scope)
  update <name>        Update existing owned MCP location from collected recipe (--location)
  enable <selector..>  Enable MCP location
  disable <selector..> Disable MCP location
  uninstall <selector> Remove MCP from target agent config (--yes)
  remove <name...>     Remove MCP recipe and overlay secrets from collection (--yes)
  edit <name>          Edit recipe, description, tags, note (--recipe-input, --tags)
  rename <old> <new>   Rename collected MCP recipe
  tag rename <old> <new> Rename an MCP tag throughout the collection
  probe <name>         Probe remote HTTP/SSE MCP endpoint for connectivity and auth
  secret status <name> List declared and configured secret keys
  secret set <name>    Set environment variable, header, or URL secret (--env, --header, --url)
  secret unset <name>  Delete secret overlay value (--env, --header, --url, --yes)

Run \`iskills help mcp <action>\` for detailed arguments, options, and JSON examples.
`,
  'help.plugin': `Usage:
  iskills plugin                       (opens interactive TUI browser when TTY is attached)
  iskills plugin <action> [arguments] [options]  (non-interactive; returns one JSON document)

Actions:
  list                 List collected Agent Plugins
  show <name>          Show a collected plugin, components, and install locations
  locations            List installed plugin locations and opaque selectors
  import               Import a standard Agent Plugin (--git, --local, --path)
  add <name...>        Install collected plugins to agents (--agent, --scope)
  update <name...>     Update collected plugins from their source (--all)
  uninstall <selector> Remove a plugin from an agent (--yes)
  remove <name...>     Remove a plugin from the collection (--yes)
  edit <name>          Update tags and note (--tags, --add-tag, --remove-tag, --note)
  tag rename <old> <new> Rename a plugin tag throughout the collection

Run \`iskills help plugin <action>\` for detailed arguments, options, and JSON examples.
`,
  'help.root': `Skill collection

Usage:
  iskills [command] [options]

Interactive Human Commands (require a TTY):
  iskills            Open skill browser TUI
  search [query]     Search skills and save into collection
  import [source]    Interactive import from local directory or Git
  config             Open configuration TUI
  mcp                Open MCP configuration browser TUI
  plugin             Open Agent Plugin browser TUI

Non-interactive Agent Commands (pure Node, no TTY required, emits single JSON document):
  skill <action>     Skill discovery, import, install, inspection, and maintenance
  mcp <action>       MCP recipe creation, installation, secrets, and toggle
  plugin <action>    Standard Agent Plugin collection and installation
  collection <action> Collection Git repository management and explicit sync
  config get|set     Inspect or mutate configuration (locale, mcpSecretsInGit)
  agents             Inspect supported Agents, skill paths, and writable configs
  status             Offline status check of collection, Git state, and read issues

Options:
  -h, --help         Show help (or: iskills help <command path>)
  -v, --version      Show version

Tip: Run \`iskills help skill\`, \`iskills help mcp\`, or \`iskills help plugin\` to list available actions.
`,
  'config.localeTitle': 'UI language',
  'config.localeSystem': 'Follow system',
  'config.localeZh': '中文',
  'config.localeEn': 'English',
  'config.remoteTitle': 'Collection remote',
  'config.remoteUnset': 'Not set',
  'config.settingsTitle': ' Settings ',
  'config.settingsFooter': '←→ change · Esc close',
  'config.changeValue': 'Change',
  'config.editValue': 'Edit',

  // ── domain core ─────────────────────────────────────────────────────────
  'domain.unsafeSkillName': 'Unsafe skill name: {name}',
  'domain.unsafeSourcePath': 'Unsafe source subpath: {path}',
  'domain.symlinkEscapesTree': 'Skill contains a symlink that escapes its tree: {path}',
  'domain.skillExistsInCollection': 'Skill already exists in collection: {name}',
  'domain.gitCommitFailed': 'Warning: collection Git commit failed: {error}',
  'domain.importFailedRollback': 'Import failed: {error}; rollback failed: {rollback}',
  'domain.invalidTagName': 'Invalid tag name (empty, comma, path separator, leading dot, control character, or reserved name _untagged): {name}',
  'domain.tagDirCaseConflict': 'Tag directory "{tag}" conflicts in letter case with existing directory "{existing}".',
  'domain.duplicateSkillInCollection': 'Skill "{name}" exists in multiple tag directories: {paths}',
  'domain.migrateFailedRollback': 'Migration failed: {error}; rollback failed: {rollback}',
  'domain.renameTagFailedRollback':
    'Failed to rename tag: {error}; rollback failed: {rollback}',
  'domain.warnConflictCleanup': 'Warning: failed to clean old conflict directory: {error}',
  'domain.warnReplaceBackupCleanup': 'Warning: failed to clean replace backup: {error}',
  'domain.warnOriginNotRestored':
    'Warning: origin is no longer a symlink into the collection; left unchanged: {path}',
  'domain.noUsageInScope': 'No usage of skill in current scope: {name}',
  'domain.usageNotExpectedLink':
    'Usage path is not the expected symlink; not deleted: {path}',
  'domain.notInCollection': 'Not in collection: {name}',
  'domain.sourceNotBound': 'Skill has no Git source to unbind: {name}',
  'domain.unbindFailedRollback':
    'Failed to unbind source: {error}; rollback failed: {rollback}',
  'domain.removeNeedsConfirm': 'Removing from collection requires confirmation',
  'domain.removedWithRestore': 'Removed {name} from collection and restored {path}.',
  'domain.removed': 'Removed {name} from collection.',
  'domain.cyclicSymlink': 'Skill contains a cyclic symlink: {path}',
  'domain.unresolvableSymlink': 'Skill contains an unresolvable symlink: {path}',
  'domain.symlinkOutside': 'Skill contains a symlink pointing outside its tree: {path}',
  'domain.copyStillHasSymlink': 'Copy still contains a symlink: {path}',
  'domain.cannotOpCollectionByPath':
    'Cannot {operation} collection content by location: {path}',
  'domain.locationGone': 'Skill location no longer exists: {path}',
  'domain.locationChangedNotDeleted': 'Skill location changed; not deleted: {path}',
  'domain.locationChanged': 'Skill location changed: {path}',
  'domain.notAReference': 'Skill location is not a reference: {path}',
  'domain.referenceUnresolvable': 'Skill reference could not be resolved: {path}',
  'domain.referenceNotDir': 'Skill reference target is not a directory: {path}',
  'domain.copyNameChanged': 'Copied skill name changed: {path}',
  'domain.materializeFailedRollbackItem':
    'Convert to copy failed: {error}; rollback failed: {path}: {rollback}',
  'domain.stateRollback': 'State: {error}',
  'domain.materializeFailedRollback':
    'Convert to copy failed: {error}; rollback failed: {rollback}',
  'domain.warnMaterializeTempCleanup':
    'Warning: failed to clean convert-to-copy temp directory: {error}',
  'domain.collectionLinkChanged': 'Collection link changed; not deleted: {path}',
  'domain.mergeNotValidSkill': 'Merge result is not a valid skill: {name}',
  'domain.opDelete': 'delete',
  'domain.opMaterialize': 'convert to copy',
  'mcp.unsafeName': 'Unsafe MCP name: {name}',
  'mcp.sameNameExistsReplace':
    'Collection already has MCP {name}; confirm and use --replace',
  'mcp.missingInCollection': 'MCP not in collection: {name}',
  'mcp.unknownAgent': 'Unknown agent: {name}',
  'mcp.notWritable': 'Cannot write MCP config for agent {name}',
  'mcp.borrowedNotMutable': 'Cannot change source config from a borrowed row: {name}',
  'mcp.probeUnsupported': 'Only http transport can be probed: {name}',
  'mcp.specifyNames': 'Specify an MCP name',
  'mcp.useYesToConfirm': 'Use --yes to confirm',
  'mcp.noEntries': 'No importable MCP configs',
  'mcp.useAllOrInteractive': 'Use --all or choose MCPs interactively',
  'mcp.selectImport': 'Select MCPs to import',
  'mcp.importConfirm': 'Import {count} into the collection?',
  'mcp.replaceConfirm': 'Replace collection MCP {name}?',
  'mcp.importFromJson': 'Import from JSON',
  'mcp.jsonSourcePrompt': 'JSON file path, or JSON:',
  'mcp.jsonInvalid': 'Not valid MCP JSON',
  'mcp.jsonNoServers': 'No recognizable MCP in the JSON',
  'mcp.jsonReviewTitle': 'Import from JSON',
  'mcp.jsonSecretKeys': 'Overlay: {keys}',
  'mcp.jsonSecretPlaceholders': 'Secret keys: {keys}',
  'mcp.jsonConflict': 'Name conflict',
  'mcp.jsonCollectedAs': 'Already collected as {name}',
  'mcp.jsonUnchanged': 'Already collected (same endpoint)',
  'mcp.jsonNoneSelectable': 'No MCP to import',
  'mcp.createNeedsFields': 'Creating an MCP requires a transport and launch details',
  'mcp.ttyRequired': 'The MCP UI needs stdin and stdout TTYs; this terminal cannot.',
  'cli.unknownMcpCommand': 'Unknown mcp subcommand: {command}',
  'plugin.ttyRequired': 'The Agent Plugin UI needs stdin and stdout TTYs; this terminal cannot.',
  'cli.unknownPluginCommand': 'Unknown plugin subcommand: {command}',
  'plugin.title': 'Agent Plugins',
  'plugin.empty': 'No plugins yet',
  'plugin.selectToView': 'Select a plugin to view details',
  'plugin.skills': 'Skills',
  'plugin.mcps': 'MCP',
  'plugin.locations': 'Locations',
  'plugin.installTitle': 'Install plugins',
  'plugin.pluginLine': 'Plugins: {names}',
  'plugin.targetsTab': 'Target Agents',
  'plugin.targetsLine': 'Install to: {value}',
  'plugin.noWritableAgents': 'No writable Agent plugin directory is available',
  'plugin.replaceTargetConfirm': 'Replace the existing plugin {name} in {agent}?',
  'plugin.installResult': 'Installed: {committed} new, {unchanged} unchanged',
  'plugin.updateResult': 'Updated: {updated} changed, {unchanged} unchanged',
  'plugin.deleteCollectionConfirm': 'Remove {name} from the collection? Installed locations stay.',
  'plugin.removeResult': 'Removed {count} plugin(s) from the collection',
  'plugin.uninstallConfirm': 'Uninstall plugin {name} from {agent} ({scope})?',
  'plugin.uninstallResult': 'Uninstalled {count} plugin location(s)',
  'plugin.importTitle': 'Import an Agent Plugin',
  'plugin.importLocal': 'Import from local directory',
  'plugin.importGit': 'Import from Git repository',
  'plugin.localPrompt': 'Plugin directory',
  'plugin.gitPrompt': 'Git source (owner/repo or URL)',
  'plugin.gitPathPrompt': 'Plugin path in the repository',
  'plugin.importing': 'Importing plugin…',
  'plugin.alreadyCollected': 'Plugin {name} is already collected',
  'plugin.imported': 'Imported plugin {name}',
  'plugin.collectResult': 'Collected: {collected} new, {unchanged} already collected',
  'plugin.replaceCollectionConfirm': 'A plugin with this name is already collected. Replace it with {source}?',
  'plugin.tagsSaved': 'Updated tags for {name}',
  'plugin.noteSaved': 'Updated note for {name}',
  'plugin.renamedTag': 'Renamed the tag on {count} plugin(s)',
  'plugin.helpNavMove': 'Change layer, or move in the list / tag column',
  'plugin.helpNavTab': 'Move within the main tabs, agent row, or tag column',
  'plugin.helpNavAgent': 'Switch agent from any layer',
  'plugin.helpNavFilter': 'Filter',
  'plugin.helpNavDetail': 'Collection: enter the detail column to edit tags or note',
  'plugin.helpSelectToggle': 'Toggle selection',
  'plugin.helpSelectEnter': 'Collection: install current or selected (choose project/global and agents first)',
  'plugin.helpCollectImport': 'Collect current or selected from Project / Global',
  'plugin.helpMore': 'More actions (import from local directory or Git repository)',
  'plugin.helpDelete': 'Collection: delete; Project / Global: uninstall',
  'mcp.namePrompt': 'MCP name:',
  'mcp.transportPrompt': 'Transport',
  'mcp.commandPrompt': 'Command (with args)',
  'mcp.urlPrompt': 'URL',
  'mcp.keysPrompt': 'Secret key names (optional, comma-separated)',
  'mcp.created': 'Created MCP: {name}',
  'mcp.alreadyCollectedAs': 'Already collected as {name}; skipped.',
  'mcp.importedCount': 'Imported {count} MCP(s).',
  'mcp.selectAdd': 'Select MCPs to install',
  'mcp.selectAgents': 'Select target agents',
  'mcp.addConfirm': 'Install {count} MCP(s)?',
  'mcp.addedCount': 'Installed at {count} location(s).',
  'mcp.noWritableAgents': 'No writable agents',
  'mcp.installTitle': 'Install MCP',
  'mcp.targetsTab': 'Target agents',
  'mcp.mcpLine': 'MCP: {names}',
  'mcp.targetsLine': 'Target agents: {value}',
  'mcp.borrowedMark': '↪',
  'mcp.fromSource': 'From {source}',
  'mcp.toggle': 'Toggle',
  'mcp.login': 'Sign in',
  'mcp.signedIn': 'Signed in',
  'mcp.signedOut': 'Not signed in',
  'mcp.secrets': 'Secrets',
  'mcp.secretsSet': 'Set',
  'mcp.secretsUnset': 'Not set',
  'mcp.secretsSaved': 'Saved secrets',
  'mcp.secretsTitle': 'Fill secrets',
  'mcp.secretKeyStep': 'Key',
  'mcp.secretValueStep': 'Value',
  'mcp.accessTokenPrompt': 'Access token (Bearer):',
  'mcp.rename': 'Rename',
  'mcp.renamedTag': 'Renamed the tag on {count} MCP item(s)',
  'mcp.enabled': 'On',
  'mcp.disabled': 'Off',
  'mcp.owned': 'Owned',
  'mcp.borrowed': 'Borrowed',
  'mcp.transport': 'Transport',
  'mcp.endpoint': 'Endpoint',
  'mcp.nativeKey': 'Location key',
  'mcp.probe': 'Probe',
  'mcp.probeReachable': 'reachable',
  'mcp.probeNeedsAuth': 'needs auth',
  'mcp.probeFailed': 'failed',
  'mcp.emptyCollection': 'No MCPs in the collection yet',
  'mcp.emptyLocations': 'No MCP configs here',
  'mcp.selectToView': 'Select an MCP to view',
  'mcp.deleteCollectionConfirm': 'Remove {name} from the collection? Installed locations stay.',
  'mcp.deleteLocationConfirm': 'Delete {name} from {agent}?',
  'mcp.updateDriftConfirm': '{name} on {agent} differs from the collection. Overwrite?',
  'mcp.tokenPrompt': 'Secret (e.g. Bearer token)',
  'mcp.headerPrompt': 'Header name',
  'mcp.loginSaved': 'Saved sign-in secret',
  'mcp.renamed': 'Renamed to {name}',
  'mcp.helpNavMove': 'Change layer, or move in the list / tag column',
  'mcp.helpNavTab': 'Move within the main tabs, agent row, or tag column',
  'mcp.helpNavAgent': 'Switch agent from any layer',
  'mcp.helpNavFilter': 'Filter',
  'mcp.helpNavDetail': 'Collection: enter the detail column to rename, sign in, or fill secrets',
  'mcp.helpSelectToggle': 'Toggle selection',
  'mcp.helpSelectEnter': 'Collection: install current or selected (choose project/global and agents first)',
  'mcp.helpCollectImport': 'Import current or selected from Project / Global',
  'mcp.helpMore': 'More actions (import from JSON)',
  'mcp.helpProbe': 'Probe HTTP endpoint',
  'config.mcpSecretsTitle': 'Put MCP secrets in Git',
  'config.mcpSecretsYes': 'Yes',
  'config.mcpSecretsNo': 'No (default)',

  // ── git ─────────────────────────────────────────────────────────────────
  'git.initFailed': 'Could not initialize collection Git: {error}',
  'git.remoteEmpty': 'Remote URL cannot be empty',
  'git.cloneFailed': 'Could not clone Git source: {error}',
  'git.conflictResolved': 'Collection Git conflict resolved.',
  'git.appliedManualUpdate': 'Applied manually resolved update: {skill}',
  'git.conflictWithOrigin':
    'Collection conflicts with origin; sync in the main TUI then resolve manually',
  'git.backgroundSyncFailed': 'Background collection sync failed: {error}',
  'git.branchMissing': 'Source branch does not exist: {ref}',
  'git.commitMissing': 'Previous sync commit not found in source history: {commit}',
  'git.upstreamDeletedNeedsConfirm':
    'Upstream deleted {name}; caller must confirm or explicitly allow removal',
  'git.missingBaseline':
    'Missing import baseline for first update; re-import or rebind the source',
  'git.notARepo': 'Collection is not a Git repository',
  'git.syncConflictManual':
    'Collection Git sync conflict; resolve manually with Git',
  'git.syncFailed': 'Collection Git sync failed: {error}',
  'git.initDone': 'Initialized collection Git.',
  'git.alreadyInit': 'Collection Git already initialized.',
  'git.configureRemotePrompt': 'Configure a remote repository?',
  'git.remoteAddressPrompt': 'Remote repository URL:',
  'git.remoteConfigured': 'Configured remote origin.',

  // ── commands / library ──────────────────────────────────────────────────
  'cmd.sameNameExistsReplace':
    'Collection already has skill {name}; confirm and use --replace',
  'cmd.oneSkillNameOnly': 'Only one skill name is allowed',
  'cmd.skillNamePrompt': 'Skill name:',
  'cmd.createdSkill': 'Created skill: {name}',
  'cmd.warnOpenPathFailed': 'Warning: could not open directory: {error}',
  'cmd.skillMissingInSource': 'Skill not found in source repository: {name}',
  'cmd.skillDuplicateInSource':
    'Multiple skills with the same name in source repository: {name}',
  'cmd.conflictingSourceExists':
    'Collection already has skill {name} from a different source; use --replace',
  'cmd.unverifiedSourceExists':
    'Collection already has skill {name} (source unverified); confirm and use --replace',
  'cmd.conflictsExistReplace':
    'Already in collection: {names}; confirm and use --replace',
  'cmd.replaceSameNameConfirm': 'Replace same-name collection entries {names}?',
  'cmd.importedCount': 'Imported {count} skill(s).',
  'cmd.unknownAgent': 'Unknown agent: {name}',
  'cmd.noPresentAgents':
    'No installed agent root detected; pass --agent to specify one',
  'cmd.agentDisplayAgents': 'Standard Agent Skills',
  'cmd.cannotSourceAndGlobal': 'Cannot specify both a source and -g',
  'cmd.oneImportRootOnly': 'Only one import root is allowed',
  'cmd.noSkillMd': 'No SKILL.md found',
  'cmd.useAllOrInteractive': 'Use --all or choose skills interactively',
  'cmd.scanGlobalSkills': 'Scan global skill directories',
  'cmd.selectRepoSkills': 'Select skills in this repository',
  'cmd.foundSkills': 'Skills found',
  'cmd.useYesToConfirmImport': 'Use --yes to confirm import',
  'cmd.globalNeedsAgent': 'Specify --agent when adding to global directories',
  'cmd.selectGlobalAgent': 'Select global agent directories:',
  'cmd.agentGlobalOnly':
    'Agent {name} only supports global skill directories; use --global',
  'cmd.multipleAgentDirs': 'Multiple agent directories detected:',
  'cmd.missingInCollection': 'Not in collection: {names}',
  'cmd.specifySkillNames': 'Specify skill name(s)',
  'cmd.scanCurrentDir': 'Scan current directory',
  'cmd.scanGlobalAgents': 'Scan common global agent directories',
  'cmd.enterPathOrGit': 'Enter a local path or Git source',
  'cmd.emptyCollectionImportWhere':
    'Collection is empty. Where should skills be imported from?',
  'cmd.pathOrGitPrompt': 'Path or Git source:',
  'cmd.searchCollection': 'Search collection:',
  'cmd.selectSkills': 'Select skills:',
  'cmd.targetPointsSelf': 'Target would point at the skill itself: {target}',
  'cmd.replaceTargetConfirm': 'Target already exists. Replace {target}?',
  'cmd.replaceTargetsConfirm':
    'The following {count} target(s) already exist. Replace all?',
  'cmd.targetExistsReplace':
    'Target already exists: {target}; confirm and use --replace',
  'cmd.crossAgentUnsupported':
    'Cannot install "{name}" across agents ({path}): only collection refs or real directories',
  'cmd.crossAgentAmbiguousSource':
    'Multiple different sources for "{name}" would install to the same target: {target}',
  'cmd.noOtherAgentTargets': 'No other agent with a different path to install to',
  'cmd.selectInstallAgents': 'Install to other agents:',
  'domain.installRollbackFailed': 'Installation failed: {target}; error: {error}; rollback failed: {rollback}. Recovery material: {backup}',
  'domain.installCleanupFailed': 'Installed: {target}; cleanup failed: {error}. Retained material: {backup}',
  'cmd.installBatchFailed': 'Installation failed: {failed}; {error}\nCompleted: {completed}\nNot attempted: {pending}\nSkipped: {skipped}',
  'cmd.addedSkillsToDirs':
    'Added {skills} skill(s) to {dirs} directory(ies){copy}.',
  'cmd.addedCopySuffix': ' (copy)',
  'cmd.invalidGitSource': 'Not a valid Git source: {input}',
  'cmd.syncDone': 'Sync complete',
  'cmd.upstreamDeleted': 'Upstream deleted',
  'cmd.upstreamDeletedConfirm':
    'Upstream deleted {name}. Run collection removal?',
  'cmd.linkKindLine': '{kind}: {path}',
  'cmd.updateFailedLine': '{name}: update failed — {error}',
  'cmd.updatedCount': 'Updated {count}',
  'cmd.updatedWithFailed': 'Updated {updated}, failed {failed}',
  'cmd.addTagsForSkills': 'Add tags for {count} skill(s)',
  'cmd.tagged': 'Tags added',
  'cmd.replaceTargetTitle': 'Replace target',
  'cmd.addedCount': 'Added {count}',
  'cmd.removedOne': 'Removed {name}',
  'cmd.removedCount': 'Removed {count}',
  'cmd.deletedOne': 'Deleted {name}',
  'cmd.deletedCount': 'Deleted {count} location(s)',
  'cmd.materializedOne': 'Converted to a copy',
  'cmd.materializedCount': 'Converted {count} to copies',
  'cmd.replaceCollectionTitle': 'Replace collection entry',
  'cmd.importedShort': 'Imported {count}',
  'cmd.importedPrivateShort': 'Imported {count} privately',
  'cmd.editNoteTitle': 'Edit note',
  'cmd.editNoteLabel': 'Note (Enter save, Esc cancel)',
  'cmd.editTags': 'Edit tags',
  'cmd.selectTagToRename': 'Select a tag to rename',
  'cmd.renameTagPrompt': 'New tag name (Enter save, Esc cancel)',
  'cmd.renamedSkillTag': 'Renamed the tag on {count} skill(s)',
  'cmd.tagNotFound': 'No entries use that tag',
  'cmd.tagUnchanged': 'The tag name did not change',
  'cmd.gitSourcePrompt': 'Git source (Enter continue, Esc cancel)',
  'cmd.refPrompt': 'Branch, tag, or commit (Enter continue, Esc cancel)',
  'cmd.noSkillMdInRepo': 'No SKILL.md found in target repository',
  'cmd.selectSkillInRepo': 'Select skill in repository:',
  'cmd.installAgentsProject': 'Standard Agent Skills (.agents/skills)',
  'cmd.installAgentsGlobal': 'Standard Agent Skills (~/.agents/skills)',
  'cmd.collected': 'Collected {name}.',
  'cmd.collectedSameSource':
    '{name} is already collected from the same source; update it in the main TUI.',
  'cmd.searchHttpFailed': 'Search failed (HTTP {status})',
  'cmd.searchInvalidPayload': 'Search service returned invalid data',
  'cmd.validatingCollect': 'Validating and collecting…',
  'cmd.replaceIdentityConfirm': 'Replace {name}: {from} → {to}?',
  'cmd.collectFailed': 'Collect failed: {error}',
  'cmd.retryCollect': 'Retry collect?',

  // ── footer ──────────────────────────────────────────────────────────────
  'footer.updateWithCount': 'Update({count})',
  'footer.selectedCount': 'Selected {count}',
  'footer.working': '{action}{progress}',
  'footer.workingProgress': ' {current}/{total}',
  'footer.checkFailed': '{count} check(s) failed',
  'footer.checkingUpdates': 'Checking for updates',
  'footer.healthCount': '⚠ {count}',
  'footer.errorTitle': 'Error',

  // ── health ──────────────────────────────────────────────────────────────
  'health.gitRebase': 'Collection Git rebase in progress',
  'health.gitRebaseDetail': 'Finish or abort the rebase in the collection directory, then retry',
  'health.gitMerge': 'Collection Git merge in progress',
  'health.gitMergeDetail': 'Finish or abort the merge in the collection directory, then retry',
  'health.gitDiverged': 'Collection diverged from origin/{branch}',
  'health.gitDivergedDetail': 'Press s to sync; if it still fails, resolve with Git in the collection directory',
  'health.sourceConflict': 'Skill update pending: {skill}',
  'health.sourceConflictDetail': 'Resolve the conflict workspace, then reopen the app or wait for startup finalize',
  'health.repairIntro':
    'Bring the following iskills collection issues to their completion criteria. For a source update conflict, finish the Git merge only in the conflict workspace; iskills writes the live skill once that workspace is clean — no manual copy.',
  'health.repairCollection': 'Collection directory: {root}',
  'health.repairSourceTitle': 'Skill {skill}: source update conflict',
  'health.repairSourceWorkspace': 'Complete the three-way Git merge in the conflict workspace: {path}',
  'health.repairSourceLive': 'iskills writes the in-use skill directory after the workspace is clean: {path}',
  'health.repairSourceShape':
    'The conflict workspace is its own Git repo: the current checkout is the local collection tree, branch remote is the upstream update, and base is the last collected baseline. Merge remote into the current branch.',
  'health.repairSourceIncoming': 'Incoming source: {source}',
  'health.repairSourceUnmerged': 'Currently unmerged files:',
  'health.repairSourceDone':
    'Done when, in the conflict workspace, git diff --name-only --diff-filter=U and git status --porcelain are empty, and git rev-parse MERGE_HEAD fails (no merge in progress). Then git commit to finish the merge. Reopen iskills or wait for startup finalize.',
  'health.repairGitRebaseDone':
    'Finish the rebase in the collection directory (git rebase --continue after resolving) or git rebase --abort: {root}',
  'health.repairGitMergeDone':
    'Finish the merge in the collection directory (git commit after resolving) or git merge --abort: {root}',
  'health.repairGitDivergedDone':
    'Prefer s to sync in the iskills main TUI. If that still fails, resolve the divergence from origin with Git in the collection directory: {root}',

  // ── browser ─────────────────────────────────────────────────────────────
  'browser.healthTitle': 'Alerts',
  'browser.healthEmpty': 'No alerts',
  'browser.moreActionsTitle': ' More actions ',
  'browser.moreActionsFooter': 'Enter run · Esc back',
  'browser.localSkill': 'Local · {name}',
  'browser.inCollection': 'In collection',
  'browser.notInCollection': 'Not collected',
  'browser.selectSkillToView': 'Select a skill to view',
  'browser.copyPath': 'Copy path',
  'browser.pathCopied': 'Path copied',
  'browser.copyPathFailed': 'Failed to copy path',
  'browser.unbindSource': 'Unbind source',
  'browser.unbindSourceTitle': 'Unbind source',
  'browser.unbindSourceConfirm':
    'After unbinding {name}, this collection skill will no longer check that repository for updates. The skill stays in the collection.',
  'browser.unbindSourceDone': 'Source unbound',
  'browser.copyForAgent': 'Copy for Agent',
  'browser.copyForAgentCopied': 'Copied — paste into another agent',
  'browser.copyForAgentFailed': 'Failed to copy for Agent',
  'browser.selectedSkills': 'Selected {count} skill(s)',
  'browser.skillLine': 'Skill: {names}',
  'browser.importCollectionTitle': 'Add to collection',
  'browser.importCollectionOne': 'Add {name} to the collection?',
  'browser.importCollectionMany': 'Add {count} skills to the collection?',
  'browser.importCollectionChoices': '(y/p/N) — y: public / p: private / n: cancel',
  'browser.removeCollectionTitle': 'Remove from collection',
  'browser.removeCollectionOne': 'Remove {name} from the collection?',
  'browser.removeCollectionMany': 'Remove {count} skills from the collection?',
  'browser.adoptMissingTitle': 'Adopt incomplete skills',
  'browser.adoptMissingMessage':
    'Found {count} skill folder(s) missing collection metadata (often dropped into skills/). Adopt writes default metadata (unknown source); does not invent Git/local provenance.',
  'browser.adoptedCount': 'Adopted {count} skill(s)',
  'browser.removeLocationsTitle': 'Delete skills',
  'browser.removeLocationOne': 'Delete the current location of {name}?',
  'browser.removeLocationsMany': 'Delete the {count} selected skill locations?',
  'browser.removeLocationsHint':
    'These locations will be permanently deleted; collection content (if any) is kept.',
  'browser.tabProject': 'Project {count}',
  'browser.tabGlobal': 'Global {count}',
  'browser.tabCollection': 'Collection {count}',
  'browser.jumpToGroup': 'Jump to tag:',
  'browser.detailFooterScroll': '↑/↓ scroll · ',
  'browser.detailFooterCollection': 'n note · t tags · s source · Esc back',
  'browser.detailFooterEsc': 'Esc back',
  'browser.noMatchingSkills': 'No matching skills',
  'browser.referenceName': 'Reference · {name}',
  'browser.referencePrefix': 'Reference · ',
  'browser.spaceSelect': 'Space select',
  'browser.enterViewSpaceSelect': 'Enter view · Space select',
  'browser.materializeAction': 'Convert reference to copy',
  'browser.installToAgentsAction': 'Install to other agents',
  'browser.shortcutHelpTitle': ' All shortcuts ',
  'browser.shortcutHelpFooterScroll':
    '↑/↓/wheel move · e/Space expand/collapse · ← collapse · Esc close  {range}',
  'browser.shortcutHelpFooter':
    '↑/↓/wheel move · e/Space expand/collapse · ← collapse · Esc close',
  'browser.helpNav': 'Navigation',
  'browser.helpNavMove': 'Move focus or list item',
  'browser.helpNavTab': 'Switch tab at current level',
  'browser.helpNavDetail':
    'Collection: open detail on narrow screens (↑/↓ moves editable fields); enter detail column in three-pane (project/global right column is preview only)',
  'browser.helpNavFilter': 'Filter skills',
  'browser.helpNavGroup': 'Jump to tag column / groups (when tags exist)',
  'browser.helpSelect': 'Selection',
  'browser.helpSelectToggle':
    'Toggle selection (tag column: all under that tag); list click focuses only, does not multi-select',
  'browser.helpSelectEnter':
    'Collection with selection: add. No selection: open detail (narrow) or focus detail column (three-pane). Project/global three-pane is preview-only; narrow Enter views fullscreen',
  'browser.helpCollect': 'Collect & install',
  'browser.helpCollectImport':
    'Add to collection (y public / p private; project / global selected local skills)',
  'browser.helpCollectSource': 'Open a GitHub source and import skills',
  'browser.helpMaintain': 'Maintain',
  'browser.helpMaintainTag': 'Batch tag (selected in collection)',
  'browser.helpMaintainUpdate':
    'Update: selected updatable skills, else current item',
  'browser.helpMaintainMore':
    'More · convert reference to copy / install to other agents',
  'browser.helpMaintainSync': 'Sync collection Git (when available)',
  'browser.helpMaintainDelete':
    'Delete selected; if none selected, delete current item',
  'browser.helpGlobal': 'Global',
  'browser.helpGlobalHelp': 'Open this help',
  'browser.helpGlobalQuit': 'Quit browser',
  'browser.helpGlobalEsc': 'Cancel innermost context',

  // ── components ──────────────────────────────────────────────────────────
  'comp.scrollRange': '↑/↓/wheel scroll {from}–{to} / {total}',
  'comp.quickSelect': '1–{max} quick · ',
  'comp.newTagsComma': 'New tags (comma-separated)',

  // ── import UI ───────────────────────────────────────────────────────────
  'import.privateToggle': 'Private (excluded from collection Git): {value} — press P to toggle',
  'import.confirmTitle': 'Confirm import',
  'import.selectGroups': 'Select tags',
  'import.namespace': 'Namespace',
  'browser.originalSkillName': 'Original name',
  'browser.namespaceDone': 'Namespace updated',
  'browser.namespaceKeepSkills': 'Clear namespace and restore skill names',
  'browser.namespaceDeleteSkills': 'Delete namespace and all collected skills',
  'browser.namespaceDeleteConfirm': 'Delete all collected namespaced skills from this repository?',
  'cmd.collectionIssuesBlock': 'Collection entries may affect this import; resolve them first:',
  'cmd.collectionIssuesWarning': 'Unrelated incomplete collection entries were preserved: {paths}',
  'cmd.collectionIssueTarget': 'matches an import target',
  'cmd.collectionIssueRepository': 'belongs to this repository',
  'cmd.collectionIssueNamespace': 'may use the target namespace',
  'cmd.collectionIssueUnverified': 'impact on import cannot be verified',
  'cmd.unresolvedSkillReferences': 'These same-repository skill calls target skills that are not collected or have ambiguous duplicate names: {skills}',
  'browser.namespacePrompt': 'Enter a namespace; leave blank to clear it for the repository',
  'browser.namespaceConfirm': 'Change the namespace for all collected skills from this repository?',
  'import.namespaceOptional': 'Namespace (optional)',
  'import.namespaceExistingChanges': 'Existing collected skills will be renamed:',
  'import.namespaceScroll': '↑↓ scroll changes ({start}–{end}/{total})',
  'import.newGroupsComma': 'New tags (comma-separated)',
  'import.groupInputFooter':
    'Enter finish tags · Tab back to existing · Esc cancel',
  'import.groupListFooter':
    '↑/↓ move · Space select · Tab switch input · Enter finish tags · → confirm · Esc cancel',
  'import.fromAgentPath': 'From {agent} · {path}',
  'import.detailFooterScroll': '↑/↓ scroll · ',
  'import.detailFooter': 'Esc back · Space select · Enter confirm import',
  'import.selectSkillsTitle': 'Select skills',
  'import.selectSkillsHeader':
    '{label} · selected {selected} / total {total}',
  'import.skillListFooter':
    '↑/↓ move · Space select · → detail · a select all · Enter confirm · Esc cancel',
  'import.agentTabsFooter':
    '←/→ switch agent · ↓ back to skill list · Esc cancel',
  'import.skillListFooterAgent':
    '↑/↓ move · Space select · → detail · a select current · Enter confirm · Esc cancel',

  // ── install UI ──────────────────────────────────────────────────────────
  'install.location': 'Install location',
  'install.method': 'Install method',
  'install.targetDirs': 'Target directories',
  'install.nextStep': 'Enter next',
  'install.selectAtLeastOne': 'Select at least one directory',

  // ── search UI ───────────────────────────────────────────────────────────
  'search.title': 'Search skills',
  'search.retryFooter': 'Enter retry · Esc cancel',
  'search.cancelFooter': 'Esc cancel',
  'search.listFooter': '↑/↓ select · Enter collect · Esc cancel',
  'search.minChars': 'Type at least 2 characters to search',
  'search.searching': 'Searching…',
  'search.noResults': 'No skills found',

  // ── extra UI copy ─────────────────────────────────────────────────────
  'ui.loading': 'Loading…',
  'ui.multiSelectFooter': 'Space toggle · Enter confirm · Esc cancel',
  'ui.selectFooter': '↑/↓ select · Enter confirm · Esc cancel',
  'ui.selectedCount': 'Selected {count}',
  'ui.existingTags': 'Existing tags',
  'ui.noExistingTags': 'No existing tags',
  'ui.tagEditorFooter':
    '↑/↓ move · Space select · Tab switch · Enter save · Esc cancel',
  'import.selectedGroups': 'Selected tags: {tags}',
  'import.noExistingGroups': 'No existing tags',
  'import.willImport': 'Will import {count} skill(s); tags: ',
  'import.moreItems': '… and {count} more',
  'import.confirmFooter':
    'Enter confirm import · ← back to tags · n cancel · Esc cancel',
  'import.noSkillsForAgent': 'No importable skills for this agent',
  'install.locationStepFooter': '↑/↓ select · Enter next · Esc cancel',
  'install.symlinkRecommended': 'Symlink (recommended)',
  'install.methodStepFooter': '↑/↓ select · ← back · Enter next · Esc cancel',
  'install.targetsFooter':
    '↑/↓ move · Space select · ← back · {next} · Esc cancel',
  'install.skillLine': 'Skills: {names}',
  'install.locationLine': 'Install location: {value}',
  'install.methodLine': 'Install method: {value}',
  'install.targetsLine': 'Target directories: {value}',
  'install.confirmFooter':
    'Enter confirm install · ← back · n cancel · Esc cancel',
  'install.title': 'Install skills',
};
