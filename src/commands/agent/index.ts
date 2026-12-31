import { stat, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { collectionPaths, readState } from '../../domain/core.js';
import { readUserConfig } from '../../domain/user-config.js';
import {
  OperationFailure,
  operationError,
  redactOutput,
  type OperationResult,
} from '../../domain/operation.js';
import {
  readSkills,
  readMcps,
  readResult,
  readAgents,
  readStatus,
  readSkillLocations,
  readMcpLocations,
  publicLocation,
  publicMcp,
  secretStatus,
  readDiscovery,
  readSearch,
  optionalGit,
} from '../../domain/agent-read.js';
import {
  parseArguments,
  requirePositionals,
  stringOption,
  listOption,
  type Arguments,
  type OptionKind,
} from './arguments.js';
import { executeSkillWrite } from '../../domain/agent-skill-write.js';
import { readRepositoryNamespaceRules } from '../../domain/skill-namespace.js';
import { executeMcpWrite } from '../../domain/agent-mcp-write.js';
import { executeCollectionWrite } from '../../domain/agent-collection-write.js';
import { executePluginWrite } from '../../domain/plugin/agent-write.js';
import {
  readPlugins,
  readPluginLocationsForScope,
  showPlugin,
} from '../../domain/plugin/read.js';
import {
  isPluginAgentId,
  pluginAgentIds,
  scanContext,
} from '../../domain/plugin/agents.js';
import { probeCollectedHttp } from '../../domain/mcp/write.js';
import { withProcessSignal } from '../../domain/process.js';

const READ_OPTIONS: Record<string, Record<string, OptionKind>> = {
  agents: {},
  status: {},
  'skill.list': { query: 'string', tag: 'multiple' },
  'skill.show': { body: 'boolean' },
  'skill.locations': { agent: 'multiple', scope: 'string', root: 'string' },
  'skill.discover': { git: 'string', local: 'string' },
  'skill.search': { limit: 'string' },
  'skill.namespace.list': {},
  'mcp.list': { query: 'string', tag: 'multiple' },
  'mcp.show': {},
  'mcp.locations': { agent: 'multiple', scope: 'string' },
  'mcp.secret.status': {},
  'plugin.list': { query: 'string', tag: 'multiple' },
  'plugin.show': {},
  'plugin.locations': { agent: 'multiple', scope: 'string' },
  'collection.remote.get': {},
  'config.get': {},
};

const META_OPTIONS: Record<string, OptionKind> = {
  tags: 'string',
  'add-tag': 'multiple',
  'remove-tag': 'multiple',
  note: 'string',
};
const WRITE_OPTIONS: Record<string, Record<string, OptionKind>> = {
  'skill.namespace.set': { git: 'string', namespace: 'string' },
  'skill.namespace.rename': {},
  'skill.namespace.clear': {},
  'skill.namespace.remove': { 'delete-skills': 'boolean', yes: 'boolean' },
  'skill.create': { private: 'boolean' },
  'skill.adopt': { all: 'boolean', private: 'boolean' },
  'skill.import': {
    git: 'string',
    local: 'string',
    path: 'multiple',
    all: 'boolean',
    'expect-commit': 'string',
    namespace: 'string',
    replace: 'boolean',
    tag: 'multiple',
    private: 'boolean',
  },
  'skill.install': {
    'from-location': 'multiple',
    agent: 'multiple',
    scope: 'string',
    to: 'string',
    copy: 'boolean',
    replace: 'boolean',
  },
  'skill.remove': { yes: 'boolean' },
  'skill.uninstall': { yes: 'boolean' },
  'skill.materialize': {},
  'skill.update': { all: 'boolean', 'allow-delete': 'boolean', yes: 'boolean' },
  'skill.edit': { ...META_OPTIONS, private: 'boolean', public: 'boolean' },
  'skill.tag.rename': {},
  'skill.source.bind': { git: 'string', path: 'string', replace: 'boolean' },
  'skill.source.unbind': { yes: 'boolean' },
  'mcp.create': { input: 'string' },
  'mcp.import': {
    input: 'string',
    location: 'multiple',
    name: 'string',
    replace: 'boolean',
  },
  'mcp.add': { agent: 'multiple', scope: 'string', replace: 'boolean' },
  'mcp.update': { location: 'multiple', replace: 'boolean' },
  'mcp.enable': {},
  'mcp.disable': {},
  'mcp.uninstall': { yes: 'boolean' },
  'mcp.remove': { yes: 'boolean' },
  'mcp.rename': {},
  'mcp.edit': {
    ...META_OPTIONS,
    'recipe-input': 'string',
    description: 'string',
  },
  'mcp.tag.rename': {},
  'plugin.import': {
    git: 'string',
    local: 'string',
    path: 'string',
    tag: 'multiple',
    replace: 'boolean',
  },
  'plugin.add': { agent: 'multiple', scope: 'string', replace: 'boolean' },
  'plugin.update': { all: 'boolean' },
  'plugin.uninstall': { yes: 'boolean' },
  'plugin.remove': { yes: 'boolean' },
  'plugin.edit': { ...META_OPTIONS },
  'plugin.tag.rename': {},
  'mcp.secret.set': {
    env: 'string',
    header: 'string',
    url: 'boolean',
    'value-stdin': 'boolean',
    'value-file': 'string',
  },
  'mcp.secret.unset': {
    env: 'string',
    header: 'string',
    url: 'boolean',
    yes: 'boolean',
  },
  'collection.init': { remote: 'string', replace: 'boolean' },
  'collection.migrate': {},
  'collection.sync': {},
  'collection.remote.set': { replace: 'boolean' },
  'collection.remote.clear': { yes: 'boolean' },
  'config.set': {},
};
const COMMAND_OPTIONS: Record<string, Record<string, OptionKind>> = {
  ...READ_OPTIONS,
  ...Object.fromEntries(
    Object.entries(WRITE_OPTIONS).map(([command, options]) => [
      command,
      { ...options, 'dry-run': 'boolean' as const },
    ]),
  ),
  'mcp.probe': {},
};

function commandPath(argv: string[]): { command: string; rest: string[] } {
  const depth = ['skill', 'mcp', 'plugin', 'collection', 'config'].includes(argv[0] ?? '')
    ? ['tag', 'source', 'secret', 'remote', 'namespace'].includes(argv[1] ?? '')
      ? 3
      : 2
    : 1;
  return { command: argv.slice(0, depth).join('.'), rest: argv.slice(depth) };
}

function scopes(args: Arguments): Array<'project' | 'global'> {
  const scope = stringOption(args, 'scope');
  if (scope && !['project', 'global'].includes(scope))
    throw new OperationFailure('usage.invalidArguments', 'Invalid scope.', {
      scope,
    });
  return scope ? [scope as 'project' | 'global'] : ['project', 'global'];
}

function filterItems<
  T extends { name: string; description: string; tags: string[] },
>(items: T[], args: Arguments): T[] {
  const query = stringOption(args, 'query')?.toLowerCase();
  const tags = listOption(args, 'tag');
  return items.filter(
    (item) =>
      (!query ||
        `${item.name} ${item.description}`.toLowerCase().includes(query)) &&
      tags.every((tag) => item.tags.includes(tag)),
  );
}

async function executeRead(
  command: string,
  args: Arguments,
  project: string,
  signal: AbortSignal,
): Promise<OperationResult> {
  if (command === 'agents' || command === 'status') {
    requirePositionals(args, 0);
    return command === 'agents' ? readAgents(project) : readStatus(signal);
  }
  if (command === 'plugin.list') {
    requirePositionals(args, 0);
    const { items, issues } = await readPlugins(scanContext(undefined, project));
    const query = stringOption(args, 'query')?.toLowerCase();
    const tags = listOption(args, 'tag');
    const filtered = items.filter(
      (item) =>
        (!query ||
          `${String(item.name)} ${String(item.description)}`
            .toLowerCase()
            .includes(query)) &&
        tags.every((tag) => (item.tags as string[]).includes(tag)),
    );
    return readResult({ items: filtered }, issues);
  }
  if (command === 'plugin.show') {
    const [name] = requirePositionals(args, 1);
    return {
      result: { item: await showPlugin(name!, scanContext(undefined, project)) },
    };
  }
  if (command === 'plugin.locations') {
    requirePositionals(args, 0);
    const agents = listOption(args, 'agent');
    for (const agent of agents)
      if (!isPluginAgentId(agent))
        throw new OperationFailure(
          'usage.unsupportedCapability',
          'The Agent does not support Agent Plugins.',
          { agent, supported: pluginAgentIds() },
          2,
        );
    const selectedScopes = scopes(args);
    const ctx = scanContext(undefined, project);
    const items = (
      await Promise.all(
        selectedScopes.map((scope) =>
          readPluginLocationsForScope(scope, ctx, agents),
        ),
      )
    ).flat();
    return readResult({ items });
  }
  if (command === 'config.get') {
    const [key] = requirePositionals(args, 0, 1);
    if (key && !['locale', 'mcpSecretsInGit'].includes(key))
      throw new OperationFailure(
        'usage.invalidArguments',
        'Unknown configuration key.',
        { key },
      );
    const config = await readUserConfig();
    return {
      result: key
        ? { key, value: config[key as keyof typeof config] }
        : { config },
    };
  }
  if (command === 'collection.remote.get') {
    requirePositionals(args, 0);
    return {
      result: {
        origin: await optionalGit(
          collectionPaths().root,
          ['remote', 'get-url', 'origin'],
          signal,
        ),
      },
    };
  }
  if (command === 'skill.namespace.list') {
    requirePositionals(args, 0);
    const { items, issues } = await readSkills();
    const groups = new Map<string, { namespace: string; repository: string; skills: string[] }>();
    const rules = await readRepositoryNamespaceRules();
    for (const [repository, namespace] of Object.entries(rules)) groups.set(namespace, { namespace, repository, skills: [] });
    for (const skill of items) {
      if (!skill.namespace || !skill.source.url) continue;
      const group = groups.get(skill.namespace.name) ?? { namespace: skill.namespace.name, repository: skill.source.url, skills: [] };
      group.skills.push(skill.name);
      groups.set(skill.namespace.name, group);
    }
    return readResult({ items: [...groups.values()] }, issues);
  }
  if (command === 'skill.locations' || command === 'mcp.locations') {
    requirePositionals(args, 0);
    const names = listOption(args, 'agent');
    const selectedScopes = scopes(args);
    const root = stringOption(args, 'root');
    if (root && (names.length || args.options.scope))
      throw new OperationFailure(
        'usage.invalidArguments',
        'A custom root cannot be combined with agent or scope.',
      );
    if (command === 'skill.locations')
      return readSkillLocations(project, names, selectedScopes, root);
    const locations = await readMcpLocations(project, names, selectedScopes);
    return readResult(
      {
        items: locations.entries.map((entry) => publicLocation(entry, project)),
      },
      locations.issues,
    );
  }
  if (command === 'skill.discover') {
    requirePositionals(args, 0);
    const git = stringOption(args, 'git');
    const local = stringOption(args, 'local');
    if (Boolean(git) === Boolean(local))
      throw new OperationFailure(
        'usage.invalidArguments',
        'Choose exactly one source: --git or --local.',
      );
    return readDiscovery(
      project,
      { ...(git ? { git } : {}), ...(local ? { local } : {}) },
      signal,
    );
  }
  if (command === 'skill.search') {
    const [query] = requirePositionals(args, 1);
    const limit = Number(stringOption(args, 'limit') ?? 20);
    if (query!.length < 2 || !Number.isSafeInteger(limit) || limit < 1)
      throw new OperationFailure(
        'usage.invalidArguments',
        'Search requires at least two characters and a positive integer limit.',
      );
    return readSearch(query!, limit, signal);
  }
  const collection = command.startsWith('skill.')
    ? await readSkills()
    : await readMcps();
  if (command.endsWith('.list')) {
    requirePositionals(args, 0);
    const items = filterItems<
      | Awaited<ReturnType<typeof readSkills>>['items'][number]
      | Awaited<ReturnType<typeof readMcps>>['items'][number]
    >(collection.items, args);
    return readResult(
      {
        items: command.startsWith('mcp.')
          ? await Promise.all(
              items.map(async (item) => ({
                ...publicMcp(
                  item as Awaited<ReturnType<typeof readMcps>>['items'][number],
                ),
                secrets: await secretStatus(
                  item as Awaited<ReturnType<typeof readMcps>>['items'][number],
                ),
              })),
            )
          : items,
      },
      collection.issues,
    );
  }
  const [name] = requirePositionals(args, 1);
  const item = collection.items.find((value) => value.name === name);
  if (!item)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The selected collection item does not exist.',
      { name },
    );
  if (command === 'skill.show') {
    const state = await readState();
    return {
      result: {
        item: {
          ...item,
          links: state.links.filter((link) => link.skill === name),
          ...(args.options.body
            ? {
                body: await readFile(
                  join((item as { path: string }).path, 'SKILL.md'),
                  'utf8',
                ),
              }
            : {}),
        },
      },
    };
  }
  const mcp = item as Awaited<ReturnType<typeof readMcps>>['items'][number];
  if (command === 'mcp.secret.status')
    return readResult({ items: await secretStatus(mcp) });
  return {
    result: { item: { ...publicMcp(mcp), secrets: await secretStatus(mcp) } },
  };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const help =
    ['help', '--help', '-h'].includes(argv[0] ?? '') ||
    argv.includes('--help') ||
    argv.includes('-h');
  const invocation = ['help', '--help', '-h'].includes(argv[0] ?? '')
    ? argv.slice(1)
    : argv.filter((token) => !['--help', '-h'].includes(token));
  const parsed = commandPath(invocation);
  const command = Object.hasOwn(COMMAND_OPTIONS, parsed.command)
    ? parsed.command
    : null;
  const context: {
    project: string | null;
    collection: string | null;
    dryRun: boolean;
  } = {
    project: resolve('.'),
    collection: collectionPaths().root,
    dryRun: false,
  };
  const controller = new AbortController();
  const interrupt = (): void => controller.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let outcome = 'succeeded';
  let result: Record<string, unknown> | null = null;
  let error: ReturnType<typeof operationError> | null = null;
  let warnings: ReturnType<typeof operationError>[] = [];
  try {
    if (help) {
      if (!command) {
        const namespace = parsed.command;
        if (namespace === 'skill') {
          process.stdout.write(`iskills skill <action> [arguments] [options]

Non-interactive Skill actions. Returns one JSON document.

Actions:
  list                 List collected Skills (--query, --tag)
  show <name>          Show collected Skill metadata (--body)
  locations            List absolute installation paths and link status
  search <query>       Search remote catalog on skills.sh (--limit)
  discover             Inspect candidate Skills (--git, --local)
  import               Validate and collect Skills (--git, --local, --path, --all, --expect-commit)
  create <name>        Create a minimal new collected Skill
  adopt [name...]      Adopt existing Skill directory lacking collection metadata
  install [name...]    Install collected Skills (--agent, --scope, --to, --copy)
  uninstall <path...>  Remove installation path and unregister link (--yes)
  materialize <path..> Replace collection symlink in current project with physical copy
  update [name...]     Update Skills from recorded upstream Git source
  edit <name>          Update tags (--tags, --add-tag, --remove-tag) and note (--note)
  namespace list       List repository namespace rules
  namespace set        Set a GitHub repository namespace (--git, --namespace)
  namespace rename    Rename all collected skills in a namespace
  namespace clear     Clear namespace and restore original names
  namespace remove    Delete all namespace members (--delete-skills --yes)
  tag rename <old> <new> Rename a Skill tag throughout the collection
  source bind <name>   Bind a Skill to a Git repository (--git, --path)
  source unbind <name> Remove recorded Git source binding (--yes)
  remove <name...>     Remove collected Skill and unregister usage links (--yes)

Run \`iskills help skill <action>\` for detailed arguments, options, and JSON examples.
`);
          return;
        }
        if (namespace === 'mcp') {
          process.stdout.write(`iskills mcp <action> [arguments] [options]

Non-interactive MCP actions. Returns one JSON document.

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
`);
          return;
        }
        if (namespace === 'plugin') {
          process.stdout.write(`iskills plugin <action> [arguments] [options]

Non-interactive Agent Plugin actions. Returns one JSON document.

Actions:
  list                 List collected Agent Plugins (--query, --tag)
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
`);
          return;
        }
        if (namespace === 'collection') {
          process.stdout.write(`iskills collection <action> [arguments] [options]

Manage collection Git repository and synchronization.

Actions:
  init                 Initialize collection Git repository (--remote)
  sync                 Synchronize collection with remote Git repository in foreground
  remote get           Show configured Git remote URL
  remote set <url>     Configure Git remote URL
  remote clear         Remove configured Git remote URL (--yes)

Run \`iskills help collection <action>\` for details.
`);
          return;
        }
        if (namespace === 'config') {
          process.stdout.write(`iskills config <action> [arguments]

Manage collection preferences.

Actions:
  get [key]            Read all config or a specific key (locale, mcpSecretsInGit)
  set <key> <value>    Update a config key (locale: system|zh|en, mcpSecretsInGit: true|false)

Run \`iskills help config <action>\` for details.
`);
          return;
        }
        if (invocation.length === 0) {
          process.stdout.write('iskills Agent CLI\n\nCommands: agents, status, skill <action>, mcp <action>, plugin <action>, collection <action>, config get|set\n\nRun `iskills help <command path>` for a command description, arguments, options, output format, and exit codes.\nAgent commands never prompt and emit one JSON document. Use --dry-run to inspect writes before applying them.\n');
          return;
        }
      }
    }
    if (!command)
      throw new OperationFailure('usage.unknownCommand', 'Unknown command.', {
        command: parsed.command,
      });
    if (help) {
      const argumentsByCommand: Record<string, string> = {
        'skill.show': '<name>',
        'skill.search': '<query>',
        'skill.namespace.set': '',
        'skill.namespace.rename': '<old> <new>',
        'skill.namespace.clear': '<namespace>',
        'skill.namespace.remove': '<namespace>',
        'skill.create': '<name>',
        'skill.adopt': '[name...]',
        'skill.install': '[name...]',
        'skill.remove': '<name...>',
        'skill.update': '[name...]',
        'skill.uninstall': '<absolute-path...>',
        'skill.materialize': '<absolute-path...>',
        'skill.edit': '<name>',
        'skill.tag.rename': '<from> <to>',
        'skill.source.bind': '<name>',
        'skill.source.unbind': '<name>',
        'mcp.show': '<name>',
        'mcp.create': '<name>',
        'mcp.add': '<name...>',
        'mcp.update': '<name>',
        'mcp.enable': '<selector...>',
        'mcp.disable': '<selector...>',
        'mcp.uninstall': '<selector...>',
        'mcp.remove': '<name...>',
        'mcp.edit': '<name>',
        'mcp.rename': '<from> <to>',
        'mcp.tag.rename': '<from> <to>',
        'mcp.probe': '<name>',
        'mcp.secret.set': '<name>',
        'mcp.secret.unset': '<name>',
        'mcp.secret.status': '<name>',
        'plugin.show': '<name>',
        'plugin.import': '',
        'plugin.add': '<name...>',
        'plugin.update': '[name...]',
        'plugin.uninstall': '<selector...>',
        'plugin.remove': '<name...>',
        'plugin.edit': '<name>',
        'plugin.tag.rename': '<from> <to>',
        'collection.remote.set': '<source>',
        'config.get': '[key]',
        'config.set': '<key> <value>',
      };
      const OPTION_DOCS: Record<string, string> = {
  project: 'Target project root directory (defaults to current working directory).',
  'dry-run': 'Preflight and validate the operation, computing items and git actions without persisting changes.',
  query: 'Substring filter matched against name and description (case-insensitive).',
  tag: 'Filter by tag (all specified tags must match) or assign tags on import.',
  body: 'Include full SKILL.md file content in the returned item object.',
  agent: 'Target Agent identifier(s). Plugin commands support the Agent Plugins 1.0 hosts agents, codex, and cursor.',
  scope: 'Target configuration scope: "project" or "global".',
  root: 'Custom destination skill root directory for locations query.',
  git: 'Git repository specifier (owner/repo, https://... or git@...).',
  local: 'Absolute or relative path to a local directory.',
  limit: 'Maximum number of items to return (positive integer).',
  path: 'Relative path within the source repository/directory to the skill directory (e.g. skills/my-skill, or "." if root is the skill itself). Required unless --all is specified.',
  all: 'Target all discovered or eligible skills/locations instead of specifying individual names (or specify --all to import all skills from source).',
  'expect-commit': 'Expected Git commit hash; rejects import if repository HEAD differs without pinning the ref.',
  namespace: 'Optional GitHub repository namespace; one namespace per repository.',
  'delete-skills': 'Required with namespace remove to explicitly delete all collected members.',
  private: 'Keep the skill local: exclude its files and metadata from collection Git.',
  public: 'Allow the skill files and metadata to be tracked by collection Git again.',
  replace: 'Explicitly authorize replacing existing content or configuration.',
  yes: 'Explicitly authorize destructive operations (delete, remove, uninstall, clear).',
  'from-location': 'Source skill installation path to replicate across other agents.',
  to: 'Custom installation root directory.',
  copy: 'Install skill as a directory copy rather than a symlink reference.',
  'allow-delete': 'Explicitly allow skill update to delete a local skill if it was deleted in upstream Git.',
  tags: 'Full replacement array of tags as a JSON string (e.g. \'["tag1", "tag2"]\').',
  'add-tag': 'Tag name to add to existing tags.',
  'remove-tag': 'Tag name to remove from existing tags.',
  note: 'Private note text (pass empty string to clear).',
  input: 'Path to UTF-8 JSON file containing recipe or server snippet (or "-" for stdin).',
  location: 'Target opaque MCP location selector string returned by `mcp locations`.',
  name: 'Explicit name for the MCP or skill.',
  'recipe-input': 'Path to UTF-8 JSON file containing updated recipe object (or "-" for stdin).',
  description: 'Updated description text for MCP.',
  env: 'Environment variable name for MCP secret.',
  header: 'HTTP header name for MCP secret (e.g. Authorization; case-insensitive).',
  url: 'Set the full URL secret (used when recipe URL omits query parameters or credentials).',
  'value-stdin': 'Read secret value directly from standard input (stripped of single trailing newline).',
  'value-file': 'Path to file containing the secret value (stripped of single trailing newline).',
  remote: 'Remote Git repository URL for the collection.',
};

const COMMAND_EXAMPLES: Record<string, string[]> = {
  'skill.list': [
    'iskills skill list --query review',
    'iskills skill list --tag linter --tag git',
  ],
  'skill.show': [
    'iskills skill show my-skill',
    'iskills skill show my-skill --body',
  ],
  'skill.search': [
    'iskills skill search "code review"',
    'iskills skill search security --limit 5',
  ],
  'skill.discover': [
    'iskills skill discover --git anthropics/skills',
    'iskills skill discover --local ../my-skills-repo',
  ],
  'skill.import': [
    'iskills skill import --git anthropics/skills --path skills/review',
    'iskills skill import --git anthropics/skills --all --expect-commit a1b2c3d --dry-run',
    'iskills skill import --local ./my-skill-dir --path . --dry-run',
    'iskills skill import --local ./skills-monorepo --all',
  ],
  'skill.create': [
    'iskills skill create my-new-skill --private',
  ],
  'skill.install': [
    'iskills skill install my-skill --agent codex --scope project',
    'iskills skill install my-skill --agent cursor --scope global --copy',
    'iskills skill install my-skill --to ./custom/agent/skills',
  ],
  'skill.locations': [
    'iskills skill locations --scope project',
    'iskills skill locations --agent codex',
  ],
  'skill.uninstall': [
    'iskills skill uninstall /path/to/project/.agents/skills/my-skill --yes',
  ],
  'skill.materialize': [
    'iskills skill materialize /path/to/project/.agents/skills/my-skill',
  ],
  'skill.update': [
    'iskills skill update my-skill',
    'iskills skill update --all --dry-run',
    'iskills skill update my-skill --allow-delete --yes',
  ],
  'skill.edit': [
    'iskills skill edit my-skill --private',
    'iskills skill edit my-skill --public',
    'iskills skill edit my-skill --add-tag featured --note "Production ready"',
    'iskills skill edit my-skill --tags \'["ci", "testing"]\'',
  ],
  'skill.remove': [
    'iskills skill remove my-skill --yes',
  ],
  'mcp.list': [
    'iskills mcp list',
    'iskills mcp list --query github',
  ],
  'mcp.create': [
    'iskills mcp create github-mcp --input recipe.json',
  ],
  'mcp.import': [
    'iskills mcp import --input snippet.json --name custom-server',
    'iskills mcp import --location "<selector-from-mcp-locations>"',
  ],
  'mcp.locations': [
    'iskills mcp locations',
    'iskills mcp locations --agent claude --scope project',
  ],
  'mcp.add': [
    'iskills mcp add github-mcp --agent claude --scope project',
    'iskills mcp add github-mcp --agent cursor --scope global --replace',
  ],
  'mcp.secret.set': [
    'iskills mcp secret set github-mcp --header Authorization --value-file token.txt',
    'printf \'%s\' "$SECRET" | iskills mcp secret set github-mcp --env GITHUB_TOKEN --value-stdin',
  ],
  'mcp.secret.status': [
    'iskills mcp secret status github-mcp',
  ],
  'mcp.probe': [
    'iskills mcp probe github-mcp',
  ],
  'plugin.list': [
    'iskills plugin list',
    'iskills plugin list --query review',
  ],
  'plugin.show': [
    'iskills plugin show my-plugin',
  ],
  'plugin.import': [
    'iskills plugin import --local ./my-plugin --dry-run',
    'iskills plugin import --git owner/plugin-repo --path plugins/my-plugin',
  ],
  'plugin.add': [
    'iskills plugin add my-plugin --agent agents --scope project',
    'iskills plugin add my-plugin --agent codex --scope global --replace',
  ],
  'plugin.locations': [
    'iskills plugin locations',
    'iskills plugin locations --agent cursor --scope global',
  ],
  'plugin.update': [
    'iskills plugin update my-plugin',
    'iskills plugin update --all --dry-run',
  ],
  'plugin.uninstall': [
    'iskills plugin uninstall "<selector>" --yes',
  ],
  'plugin.remove': [
    'iskills plugin remove my-plugin --yes',
  ],
  'plugin.edit': [
    'iskills plugin edit my-plugin --add-tag featured --note "Team plugin"',
  ],
  'mcp.enable': [
    'iskills mcp enable "<selector>"',
  ],
  'mcp.disable': [
    'iskills mcp disable "<selector>"',
  ],
  'mcp.uninstall': [
    'iskills mcp uninstall "<selector>" --yes',
  ],
  'mcp.remove': [
    'iskills mcp remove github-mcp --yes',
  ],
  'collection.init': [
    'iskills collection init',
    'iskills collection init --remote git@github.com:user/skills-collection.git',
  ],
  'collection.migrate': [
    'iskills collection migrate --dry-run',
    'iskills collection migrate',
  ],
  'collection.sync': [
    'iskills collection sync --dry-run',
    'iskills collection sync',
  ],
  'config.get': [
    'iskills config get',
    'iskills config get locale',
  ],
  'config.set': [
    'iskills config set locale en',
    'iskills config set mcpSecretsInGit true',
  ],
};

const SHAPES: Record<string, string> = {
  'plugin.import': `Agent Plugin Package Requirements:
The package root must contain plugin.json with the Agent Plugins 1.0 $schema.
Optional components are skills/<name>/SKILL.md and mcp.json.
Other files are copied as package data but are not managed by iskills.`,
  'skill.import': `Skill Directory Requirements:
A valid Skill is a standalone directory containing a top-level SKILL.md file.
Subdirectories and files are permitted, but symlinks that escape the skill tree root are rejected.`,
  'skill.create': `Created Skill Structure:
<collection-root>/skills/_untagged/<name>/
  └── SKILL.md  (minimal markdown template containing skill name and description)`,
  'mcp.create': `Expected --input JSON shape:
{
  "recipe": {
    "transport": "stdio" | "http" | "sse",
    "command": "string (required for stdio)",
    "args": ["string"],
    "cwd": "string",
    "url": "string (required for http/sse)",
    "envKeys": ["ENV_VAR_NAME"],
    "headerKeys": ["HEADER_NAME"]
  },
  "description": "Optional human readable description",
  "tags": ["tag1", "tag2"],
  "note": "Optional private note"
}
Note: Do not put secret values in recipe. Use \`iskills mcp secret set\` to configure secrets securely.`,
  'mcp.edit': `Expected --recipe-input JSON shape:
{
  "transport": "stdio" | "http" | "sse",
  "command": "string (for stdio)",
  "args": ["string"],
  "cwd": "string",
  "url": "string (for http/sse)",
  "envKeys": ["ENV_VAR_NAME"],
  "headerKeys": ["HEADER_NAME"]
}`,
};
const DESCRIPTIONS: Record<string, string> = {
  root: 'Agent CLI for Skills, MCP servers, and the collection. Use `iskills agents` to inspect capabilities, `iskills status` to inspect state, and `iskills <command> --help` for command details. Query commands do not mutate state. Write commands support --dry-run; inspect the JSON result before retrying failed or unknown-state operations.',
  agents: 'List supported Agents and their configured capabilities.',
  status: 'Inspect collection initialization, Git state, conflicts, and read issues without changing state.',
  'skill.list': 'List collected Skills; filter by name/description substring and all requested tags.',
  'skill.show': 'Show one exact collected Skill. --body includes SKILL.md content.',
  'skill.search': 'Search the remote Skill catalog; this does not collect or install results.',
  'skill.discover': 'Inspect a local directory or Git repository and return candidate Skills without collecting them.',
  'skill.import': 'Validate and collect selected Skills from a local directory or Git source. Local import moves the source; inspect --dry-run first.',
  'skill.create': 'Create a minimal new collected Skill.',
  'skill.adopt': 'Adopt valid Skill directories that lack collection metadata; does not infer their source.',
  'skill.install': 'Install collected Skills as references or copies. Choose explicit --agent/--scope or a custom --to root.',
  'skill.locations': 'List absolute installation paths and their relationship to the collection.',
  'skill.uninstall': 'Remove selected installation paths and their registration, preserving collected Skills. Requires --yes.',
  'skill.materialize': 'Replace eligible collection references in the current project with physical copies.',
  'skill.remove': 'Remove collected Skills and report origin restoration and removed usage paths. Requires --yes.',
  'skill.update': 'Update Skills from their recorded source. Upstream deletion requires both --allow-delete and --yes.',
  'skill.edit': 'Update tags and/or private note for a collected Skill.',
  'skill.tag.rename': 'Rename a Skill tag throughout the collection.',
  'skill.source.bind': 'Bind a collected Skill to a Git source and establish its current tree as the baseline.',
  'skill.source.unbind': 'Remove a recorded Git source binding. Requires --yes.',
  'mcp.list': 'List collected MCP recipes and secret key/configuration status; never returns secret values.',
  'mcp.show': 'Show a collected MCP recipe and secret key/configuration status; never returns secret values.',
  'mcp.locations': 'List MCP locations and their opaque selectors. Pass selectors back unchanged for location actions.',
  'mcp.create': 'Create a collected MCP from the strict recipe JSON input shape.',
  'mcp.import': 'Collect MCPs from native JSON snippets or selected MCP locations without changing their source configuration.',
  'mcp.add': 'Write collected MCPs to explicitly selected Agent and scope targets.',
  'mcp.update': 'Update only the selected owned MCP locations from a collected recipe.',
  'mcp.enable': 'Enable selected MCP locations; this sets state and is safe to repeat.',
  'mcp.disable': 'Disable selected MCP locations; this sets state and is safe to repeat.',
  'mcp.uninstall': 'Remove selected owned MCP locations while preserving the collected recipe. Requires --yes.',
  'mcp.remove': 'Remove collected MCP recipes and secrets without changing installed locations. Requires --yes.',
  'mcp.edit': 'Replace recipe and/or edit metadata for a collected MCP; changing endpoint clears prior endpoint secrets.',
  'mcp.rename': 'Rename a collected MCP and its secret-overlay key; does not change Agent native keys.',
  'mcp.tag.rename': 'Rename an MCP tag throughout the collection.',
  'mcp.probe': 'Explicitly probe a collected HTTP/SSE endpoint; does not start stdio servers.',
  'mcp.secret.set': 'Set one MCP secret from stdin or a file; the secret value is never accepted as an argv string.',
  'mcp.secret.unset': 'Delete a secret value. Requires --yes.',
  'mcp.secret.status': 'List declared/configured secret keys without returning their values.',
  'plugin.list': 'List collected Agent Plugins with components and install locations.',
  'plugin.show': 'Show one collected Agent Plugin, its manifest, components, and locations.',
  'plugin.locations': 'List installed Agent Plugin locations and opaque selectors. Pass selectors back unchanged.',
  'plugin.import': 'Validate and collect a standard Agent Plugin package from a local directory or Git source.',
  'plugin.add': 'Install collected Agent Plugins to explicitly selected Agent and scope targets.',
  'plugin.update': 'Update collected Agent Plugins from their recorded source and refresh installs.',
  'plugin.uninstall': 'Remove a plugin from one Agent target while preserving the collected package. Requires --yes.',
  'plugin.remove': 'Remove collected Agent Plugin packages without changing installed copies. Requires --yes.',
  'plugin.edit': 'Update tags and/or private note for a collected Agent Plugin.',
  'plugin.tag.rename': 'Rename an Agent Plugin tag throughout the collection.',
  'collection.init': 'Initialize collection Git and optionally configure its remote.',
  'collection.migrate': 'Migrate flat skills under skills/<name>/ into skills/<first-tag|_untagged>/<name>/ and repoint registered symlinks.',
  'collection.sync': 'Explicitly synchronize the collection with its configured remote in the foreground.',
  'collection.remote.get': 'Read the collection Git origin without initializing or changing anything.',
  'collection.remote.set': 'Set the collection Git origin; does not synchronize.',
  'collection.remote.clear': 'Remove the collection Git origin. Requires --yes.',
  'config.get': 'Read all supported configuration or one key.',
  'config.set': 'Set locale or MCP-secret Git tracking preference.',
};

      const usageLine = `Usage: iskills ${command.replaceAll('.', ' ')}${argumentsByCommand[command] ? ` ${argumentsByCommand[command]}` : ''} [options]`;
      const descriptionText = DESCRIPTIONS[command] ?? 'Run this command.';
      const optionLines = [
        '  --project <directory>    ' + OPTION_DOCS.project,
        '  -h, --help               Show help for this command.',
        ...Object.entries(COMMAND_OPTIONS[command]!).map(([key, kind]) => {
          const typeLabel = kind === 'boolean' ? '' : ' <value>';
          const repLabel = kind === 'multiple' ? ' (repeatable)' : '';
          const optStr = `  --${key}${typeLabel}${repLabel}`;
          const doc = OPTION_DOCS[key] ?? '';
          return doc ? `${optStr.padEnd(28)} ${doc}` : optStr;
        }),
      ].join('\n');

      const shapeSection = SHAPES[command] ? `\nInput Shape:\n${SHAPES[command]}\n` : '';
      const examples = COMMAND_EXAMPLES[command]?.length
        ? `\nExamples:\n${COMMAND_EXAMPLES[command]!.map((cmd) => `  ${cmd}`).join('\n')}\n`
        : '';

      process.stdout.write(
        `${usageLine}\n\n${descriptionText}\n\nOptions:\n${optionLines}\n${shapeSection}${examples}\nOutput: one JSON document (except help/version). Writes support --dry-run.\nExit codes: 0 success, 2 usage/selection/authorization, 3 preflight conflict, 1 runtime failure, 130 interrupted.\n`,
      );
      return;
    }
    const args = parseArguments(parsed.rest, COMMAND_OPTIONS[command]!);
    const stdinConsumers =
      ['input', 'recipe-input', 'value-file'].filter(
        (key) => args.options[key] === '-',
      ).length + (args.options['value-stdin'] ? 1 : 0);
    if (stdinConsumers > 1)
      throw new OperationFailure(
        'usage.invalidArguments',
        'Only one stdin consumer is allowed.',
      );
    context.dryRun = args.options['dry-run'] === true;
    context.project = resolve(stringOption(args, 'project') ?? '.');
    try {
      if (!(await stat(context.project)).isDirectory()) throw new Error();
    } catch {
      const path = context.project;
      context.project = null;
      throw new OperationFailure(
        'usage.invalidLocation',
        'The project must be an existing directory.',
        { path },
      );
    }
    process.env.SK_NO_BACKGROUND_SYNC = '1';
    process.env.ISKILLS_AGENT_CLI = '1';
    const project = context.project;
    const response = await withProcessSignal(controller.signal, async () =>
      command in READ_OPTIONS
        ? executeRead(command, args, project, controller.signal)
        : command === 'mcp.probe'
          ? executeProbe(args, controller.signal)
          : command.startsWith('skill.')
            ? executeSkillWrite({
                command,
                project,
                names: args.positional,
                options: args.options,
                signal: controller.signal,
              })
            : command.startsWith('mcp.')
              ? executeMcpWrite({
                  command,
                  project,
                  names: args.positional,
                  options: args.options,
                  signal: controller.signal,
                })
              : command.startsWith('plugin.')
                ? executePluginWrite({
                    command,
                    project,
                    names: args.positional,
                    options: args.options,
                    signal: controller.signal,
                  })
              : executeCollectionWrite(
                  command,
                  args.positional,
                  args.options,
                  controller.signal,
                ),
    );
    result = response.result;
    error = response.error ?? null;
    warnings = response.warnings ?? [];
    if (controller.signal.aborted && !error)
      error = {
        code: 'execution.interrupted',
        message: 'The operation was interrupted.',
        details: {},
        retry: 'inspect-state',
      };
    outcome = response.partial ? 'partial' : error ? 'failed' : 'succeeded';
    process.exitCode = controller.signal.aborted
      ? 130
      : (response.exitCode ?? 0);
  } catch (cause) {
    error = controller.signal.aborted
      ? {
          code: 'execution.interrupted',
          message: 'The operation was interrupted.',
          details: {},
          retry: 'inspect-state',
        }
      : operationError(cause);
    outcome = 'failed';
    process.exitCode = controller.signal.aborted
      ? 130
      : cause instanceof OperationFailure
        ? cause.exitCode
        : error.code.startsWith('usage.')
          ? 2
          : 1;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  process.stdout.once('error', (cause: NodeJS.ErrnoException) => {
    if (cause.code === 'EPIPE') process.exitCode = 1;
  });
  const envelope: Record<string, unknown> = {
    schemaVersion: 1,
    command,
    outcome,
    context,
    result,
    warnings,
    error,
  };
  if (
    error &&
    process.exitCode === 1 &&
    command &&
    Object.hasOwn(WRITE_OPTIONS, command) &&
    !context.dryRun &&
    Array.isArray(result?.items) &&
    result.items.some((item: { status?: string }) => item.status === 'failed')
  ) {
    try {
      const directory = join(collectionPaths().local, 'logs');
      const logPath = join(
        directory,
        `${Date.now()}-${process.pid}-agent.json`,
      );
      await mkdir(directory, { recursive: true });
      await writeFile(logPath, `${JSON.stringify(redactOutput(envelope))}\n`, {
        mode: 0o600,
      });
      envelope.logPath = logPath;
    } catch {}
  }
  process.stdout.write(`${JSON.stringify(redactOutput(envelope))}\n`);
}

async function executeProbe(
  args: Arguments,
  signal: AbortSignal,
): Promise<OperationResult> {
  const [name] = requirePositionals(args, 1);
  const mcp = (await readMcps()).items.find((item) => item.name === name);
  if (!mcp)
    throw new OperationFailure(
      'usage.selectionNotFound',
      'The MCP is not collected.',
      { name },
    );
  if (mcp.recipe.transport === 'stdio')
    throw new OperationFailure(
      'usage.unsupportedCapability',
      'Only HTTP/SSE endpoints can be probed.',
      { name },
    );
  let httpStatus: number | null = null;
  const status = await probeCollectedHttp(name!, {
    timeoutMs: 30_000,
    signal,
    onResponse: (value) => {
      httpStatus = value;
    },
  });
  return {
    result: { status, httpStatus },
    ...(status === 'failed'
      ? {
          error: {
            code: 'execution.networkFailed',
            message: 'The MCP endpoint could not be reached.',
            details: { name, timeoutMs: 30_000 },
            retry: 'after-fix' as const,
          },
          exitCode: 1,
        }
      : {}),
  };
}
