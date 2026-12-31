# Agent CLI

Run `iskills help` for the command tree and `iskills help <command path>` for that command's purpose, positional arguments, options, output format, and exit codes (for example, `iskills help skill import`). Agent commands run under Node, never prompt, and return one JSON document. Human entries are `iskills`, `iskills mcp`, `iskills plugin`, `iskills config`, `iskills search` and `iskills import`.

## Skills

```sh
iskills agents
iskills skill search review --limit 10
iskills skill discover --git owner/repository
iskills skill import --git owner/repository --path skills/review --expect-commit <reviewed-sha> --dry-run
iskills skill import --git owner/repository --path skills/review --expect-commit <reviewed-sha>
iskills skill import --git owner/repository --path skills/review --namespace team
iskills skill namespace list
iskills skill namespace set --git owner/repository --namespace team --dry-run
iskills skill namespace rename team group
iskills skill namespace clear group
iskills skill install review --agent codex --scope project --dry-run
iskills skill install review --agent codex --scope project
iskills skill show review --body
iskills skill locations --scope project
```

`--project <directory>` sets project context and the base for relative input paths. Install requires explicit Agent/scope or `--to <skill-root>`. Local import moves the source directory into the collection and leaves a symlink; inspect its dry-run first. `--expect-commit` verifies HEAD without changing branch tracking; `source#sha` pins the source.

Use `skill create NAME --private`, `skill import ... --private`, or `skill adopt NAME --private` to keep skills out of collection Git. Switch existing skills with `skill edit NAME --private` and restore Git tracking with `skill edit NAME --public`. Private skills remain available locally and are not synced to other machines; previously committed Git history is not erased.

Maintenance actions: `create`, `adopt`, `edit`, `tag rename`, `namespace list|set|rename|clear|remove`, `source bind`, `source unbind`, `update`, `remove`, `uninstall`, `materialize`. Names are exact. Uninstall/materialize take the absolute installation paths returned by `skill locations`. Remove/uninstall/source unbind require `--yes`; source replacement requires `--replace`. A GitHub repository uses one optional namespace across its collected skills; imports may select a subset, and subsequent imports inherit its namespace. `namespace remove` requires `--delete-skills --yes`.

## MCP

Create an input file:

```json
{"recipe":{"transport":"http","url":"https://example.com/mcp","envKeys":[],"headerKeys":["Authorization"]},"description":"Documentation"}
```

```sh
iskills mcp create docs --input docs.json
iskills mcp secret set docs --header Authorization --value-file authorization.txt
iskills mcp add docs --agent claude --scope project
iskills mcp locations --agent claude --scope project
iskills mcp disable '<selector-from-locations>'
iskills mcp update docs --location '<selector-from-locations>' --replace
iskills mcp secret status docs
```

Pass selectors unchanged. They include project, Agent, scope, ownership, source file and native key. Borrowed entries cannot be updated or uninstalled. Secret values only enter via stdin/files; JSON output reports keys and configured state. `mcp import --input` accepts native JSON snippets, while `mcp create --input` uses the strict creation shape above. Same-source import fills missing secrets without overwriting existing values. Replacing an endpoint clears old credentials.

Other actions: `list`, `show`, `import`, `edit`, `rename`, `tag rename`, `enable`, `disable`, `uninstall`, `remove`, `probe`, `secret set|unset|status`.

## Agent Plugins

Agent Plugins are standard Agent Plugins 1.0 packages: a root `plugin.json` with the agent-plugins.org schema, optional `skills/<name>/SKILL.md`, and optional `mcp.json`.

```sh
iskills plugin import --local ./my-plugin
iskills plugin import --git owner/repository --path plugins/my-plugin --dry-run
iskills plugin list --query review
iskills plugin show my-plugin
iskills plugin add my-plugin --agent agents --scope project
iskills plugin locations --scope project
iskills plugin update my-plugin
iskills plugin edit my-plugin --add-tag review --note "Team plugin"
iskills plugin uninstall '<selector-from-locations>' --yes
iskills plugin remove my-plugin --yes
```

Plugin commands support the Agent Plugins 1.0 hosts `agents`, `codex`, and `cursor`; every other Agent is rejected with `usage.unsupportedCapability`. `plugin add` requires explicit `--agent` and `--scope`. Existing different content is a conflict until `--replace`. `plugin uninstall` removes only the selected Agent location; `plugin remove` removes only the collection entry and leaves installed locations. Pass opaque selectors from `plugin locations` unchanged.

The collection always stores the standard package. Native manifests, MCP files, registries, and enable lists are generated at install time for each Agent. Invalid MCP entries inside an otherwise valid package are skipped with warnings; an invalid manifest fails the import. Codex and the standard `agents` target share `~/.agents/plugins/<name>`; uninstalling the shared copy is refused while Codex still registers it.

## Results and retries

The envelope contains `schemaVersion`, `command`, `outcome`, `context`, `result`, `warnings`, `error`. Machine decisions use stable `error.code`/`details`; messages are English. Writes report every selected item's status: `committed`, `unchanged`, `conflict`, `failed`, `not-run`; dry-run uses `planned`. `committed` means business completion, independently of `result.git`.

Exit codes: `0` completed/unchanged or only Git soft failure; `2` usage/selection/authorization; `3` preflight conflict; `1` runtime failure; `130` interrupted. A runtime failure can preserve earlier committed items. Inspect unknown recovery state before retrying; repeat unchanged operations safely. MCP recipe and secret stages are reported separately so failed secrets can be completed on retry. Read lists retain valid entries and report damaged ones in `issues` with `partial`/exit `1`.

`--replace` permits selected replacement; `--yes` permits deletion. All writes support `--dry-run`. Queries and dry-run do not create persistent state. Agent writes commit locally when Git exists and never sync in the background.

```sh
iskills status
iskills collection init --remote <git-source>
iskills collection remote get
iskills collection sync --dry-run
iskills collection sync
iskills config get
iskills config set locale en
```
