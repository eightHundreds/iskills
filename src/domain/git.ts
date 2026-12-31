import { execFile, execFileSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertSkillName,
  baselinePath,
  clearDirectory,
  collectionPaths,
  collectionGitPresentAddPaths,
  collectionGitStatusPaths,
  commitCollection,
  copyDirectoryContents,
  discoverSkills,
  errorMessage,
  ensureCollection,
  exists,
  parseGitSource,
  readMetadata,
  readSkill,
  readState,
  requireCollectionSkillPath,
  sourceSkillFile,
  validateSkillTree,
  writeMetadata,
  writeState,
} from './core.js';
import {
  installMergedCollectionSkill,
  removeFromCollection,
} from './collection-write.js';
import type {
  GitImportContext,
  GitSource,
  Skill,
  SkillLink,
  SourceConflict,
  UpdateStatus,
} from './types.js';
import { DomainError, domainNotify } from './errors.js';
import { recordRunLog } from './run-log.js';
import { runGit } from './process.js';
import { legacySiblingPathMapping, namespacedSkillName, rewriteMarkdownSiblingPaths, transformSkillTree, uniqueSourceSkillNames } from './skill-namespace.js';

/** Discover skill names in a repository via a shallow clone. */
export async function discoverRepositorySkillNames(repository: string, signal?: AbortSignal): Promise<string[]> {
  const { inspectGitSource } = await import('./agent-read.js');
  const clone = await inspectGitSource(repository, signal);
  try {
    return (await discoverSkills(clone.repository)).map((skill) => skill.name);
  } finally {
    await rm(clone.temporary, { recursive: true, force: true });
  }
}

export function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }).trim();
}

const PRIVATE_EXCLUDE_BEGIN = '# iskills private skills begin';
const PRIVATE_EXCLUDE_END = '# iskills private skills end';

/** Read the local-only privacy manifest. Invalid data must never silently allow a push. */
export async function readPrivateSkillNames(root = collectionPaths().root): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(join(root, '.local', 'private-skills.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value) || value.some((name) => typeof name !== 'string')) {
    throw new Error('invalid private skills manifest');
  }
  return [...new Set((value as string[]).map(assertSkillName))];
}

/** Identify tree paths belonging to private skills across flat and tag-subdir layouts. */
function findPrivatePathsInList(paths: readonly string[], privateNames: readonly string[]): string[] {
  if (!privateNames.length) return [];
  const privateSet = new Set(privateNames);
  const flatSkillRoots = new Set<string>();
  const bucketDirsWithSkills = new Set<string>();
  for (const path of paths) {
    if (!path.startsWith('skills/')) continue;
    const parts = path.split('/');
    // `skills/<name>/SKILL.md` -> flat legacy skill root.
    if (parts.length === 3 && parts[2] === 'SKILL.md') flatSkillRoots.add(parts[1]!);
    // `skills/<bucket>/<name>/SKILL.md` -> tag bucket directory.
    if (parts.length === 4 && parts[3] === 'SKILL.md') bucketDirsWithSkills.add(parts[1]!);
  }
  return paths.filter((path) => {
    if (path === 'namespaces.json' || path === '.local/private-skills.json') return true;
    if (path.startsWith('metadata/') && path.endsWith('.json')) {
      const name = path.slice('metadata/'.length, -'.json'.length);
      return !name.includes('/') && privateSet.has(name);
    }
    if (!path.startsWith('skills/')) return false;
    const parts = path.split('/');
    if (parts.length < 3) return false;
    const first = parts[1]!;
    const second = parts[2]!;
    // Tag-subdir layout: `skills/<bucket>/<privateName>/...`
    if (parts.length >= 4 && privateSet.has(second) && !flatSkillRoots.has(first)) return true;
    // Legacy flat layout: `skills/<privateName>/...` (never falsely match a tag bucket with a public skill inside).
    if (privateSet.has(first)) {
      if (flatSkillRoots.has(first)) return true;
      if (parts.length === 3 && !bucketDirsWithSkills.has(first)) return true;
    }
    return false;
  });
}

/** Exclusion pathspecs for collection add/status, including previously tracked paths. */
export function privateSkillExcludePathspecs(
  names: string[],
  flatNames?: readonly string[],
): string[] {
  const escapeGlob = (name: string) => name.replace(/[?*\[\\]/g, (char) => `[${char === '\\' ? '\\\\' : char}]`);
  const flatList = (flatNames ?? names).map(assertSkillName);
  // The leading **/ also prevents git add from reporting ignored excluded files.
  return [
    ...names.map(assertSkillName).flatMap((name) => [
      `:(top,exclude,glob)**/skills/*/${escapeGlob(name)}/**`,
      `:(top,exclude,glob)**/metadata/${escapeGlob(name)}.json`,
    ]),
    ...flatList.map((name) => `:(top,exclude,glob)**/skills/${escapeGlob(name)}/**`),
    ...(names.length ? [':(top,exclude,literal)namespaces.json'] : []),
  ];
}

/** Update local Git ignores and stage removal of private files without deleting them on disk.
 * Call before every collection Git add/status, after persisting the privacy manifest.
 */
export async function preparePrivateSkillsForGit(root = collectionPaths().root): Promise<string[]> {
  const names = await readPrivateSkillNames(root);
  const flatPrivateNames: string[] = [];
  for (const name of names) {
    if (await exists(join(root, 'skills', name, 'SKILL.md'))) flatPrivateNames.push(name);
  }
  const excludePath = resolve(root, await runGit(['-C', root, 'rev-parse', '--git-path', 'info/exclude']));
  let existing = '';
  try { existing = await readFile(excludePath, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const begin = existing.indexOf(PRIVATE_EXCLUDE_BEGIN);
  const end = existing.indexOf(PRIVATE_EXCLUDE_END);
  if ((begin === -1) !== (end === -1) || (begin !== -1 && end < begin)) {
    throw new Error('invalid private skills Git exclude block');
  }
  if (begin !== -1) existing = existing.slice(0, begin) + existing.slice(end + PRIVATE_EXCLUDE_END.length).replace(/^\r?\n/, '');
  const escapePattern = (path: string) => path.replace(/([\\*?\[\]])/g, '\\$1').replace(/ +$/, (spaces) => '\\ '.repeat(spaces.length));
  const patterns = [
    ...names.flatMap((name) => [
      `/skills/*/${escapePattern(name)}/**`,
      `/${escapePattern(`metadata/${name}.json`)}`,
    ]),
    ...flatPrivateNames.map((name) => `/${escapePattern(`skills/${name}`)}/**`),
    ...(names.length ? ['/namespaces.json'] : []),
  ];
  const block = [PRIVATE_EXCLUDE_BEGIN, ...patterns, PRIVATE_EXCLUDE_END, ''].join('\n');
  const next = `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${block}`;
  if (next !== await readFile(excludePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  })) {
    await mkdir(dirname(excludePath), { recursive: true });
    await writeFile(excludePath, next);
  }
  if (names.length) {
    const tracked = (await runGit(['-c', 'core.quotepath=false', '-C', root, 'ls-files', '--', 'skills', 'metadata', 'namespaces.json', '.local/private-skills.json']))
      .split('\n')
      .filter(Boolean);
    const matching = findPrivatePathsInList(tracked, names);
    if (matching.length) {
      await runGit(['-C', root, 'rm', '--cached', '--force', '--ignore-unmatch', '--', ...matching.map((path) => `:(top,literal)${path}`)]);
    }
  }
  return privateSkillExcludePathspecs(names, flatPrivateNames);
}

async function assertPrivateTreeSafe(root: string, commit: string): Promise<void> {
  const names = await readPrivateSkillNames(root);
  if (!names.length) return;
  const files = (await runGit(['-c', 'core.quotepath=false', '-C', root, 'ls-tree', '-r', '--name-only', commit, '--', 'skills', 'metadata']))
    .split('\n')
    .filter(Boolean);
  if (findPrivatePathsInList(files, names).length) {
    throw new Error('remote contains a private skill; refusing to overwrite local files');
  }
}

/** Refuse to transmit any new commit whose tree contains a currently private skill. */
async function assertPrivateHistorySafe(root: string, head: string, remoteHead?: string): Promise<void> {
  const names = await readPrivateSkillNames(root);
  if (!names.length) return;
  // Older versions committed the shared namespace manifest, which may disclose
  // a private repository even when its skill tree was excluded.
  const commits = (await runGit(['-C', root, 'rev-list', head, ...(remoteHead ? [`^${remoteHead}`] : [])])).split('\n').filter(Boolean);
  for (const commit of commits) {
    const files = (await runGit(['-c', 'core.quotepath=false', '-C', root, 'ls-tree', '-r', '--name-only', commit, '--', 'skills', 'metadata', 'namespaces.json']))
      .split('\n')
      .filter(Boolean);
    if (findPrivatePathsInList(files, names).length) {
      throw new Error('private skill exists in commits that would be pushed; remove it from the outgoing history first');
    }
  }
}

const remoteHeadCache = new Map<string, Promise<string | undefined>>();

function remoteBranchHead(url: string, ref: string): Promise<string | undefined> {
  const key = `${url}\0${ref}`;
  const cached = remoteHeadCache.get(key);
  if (cached) return cached;
  // ponytail: process-local caching is enough for one browser session.
  const request = new Promise<string | undefined>((resolve) => {
    execFile(
      'git',
      ['ls-remote', '--heads', url, `refs/heads/${ref}`],
      {
        encoding: 'utf8',
        timeout: 8000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => {
        if (error) remoteHeadCache.delete(key);
        resolve(error ? undefined : stdout.trim().split(/\s+/)[0]);
      }
    );
  });
  remoteHeadCache.set(key, request);
  return request;
}

/** After a clone confirms the branch tip, keep the session check cache in sync. */
function rememberRemoteBranchHead(url: string, ref: string, commit: string): void {
  remoteHeadCache.set(`${url}\0${ref}`, Promise.resolve(commit));
}

export async function checkGitSkillUpdates(skills: Skill[]): Promise<{
  updates: Set<string>;
  failed: number;
}> {
  const checkable = skills.flatMap((skill) => {
    const source = skill.source;
    if (
      source?.type !== 'git' ||
      source.refType !== 'branch' ||
      !source.url ||
      !source.ref ||
      !source.commit
    ) return [];
    return [{ name: skill.name, url: source.url, ref: source.ref, commit: source.commit }];
  });
  const results = await Promise.all(checkable.map(async (skill) => ({
    ...skill,
    remote: await remoteBranchHead(skill.url, skill.ref),
  })));

  return {
    updates: new Set(results.filter((skill) => skill.remote && skill.remote !== skill.commit)
      .map((skill) => skill.name)),
    failed: results.filter((skill) => !skill.remote).length,
  };
}

export async function initCollectionGit(signal?: AbortSignal): Promise<boolean> {
  const { root } = await ensureCollection();
  const gitDir = join(root, '.git');
  const created = !(await exists(gitDir));

  try {
    if (created) await runGit(['-C', root, 'init', '--quiet', '-b', 'main'], signal);
    try {
      await runGit(['-C', root, 'rev-parse', '--verify', '--quiet', 'HEAD'], signal);
      return false;
    } catch {}

    for (const [key, fallback] of [
      ['user.name', 'Skill Collection'],
      ['user.email', 'iskills@localhost'],
    ] as const) {
      let value = '';
      try {
        value = await runGit(['-C', root, 'config', '--get', key], signal);
      } catch {}
      if (!value) await runGit(['-C', root, 'config', key, fallback], signal);
    }
    const privateExcludes = await preparePrivateSkillsForGit(root);
    const addPaths = await collectionGitPresentAddPaths(root, privateExcludes);
    if (addPaths.length) await runGit(['-C', root, 'add', '-A', '--', ...addPaths, ...privateExcludes], signal);
    await runGit(['-C', root, 'commit', '--quiet', '-m', 'initialize skill collection'], signal);
    return true;
  } catch (error) {
    if (created) await rm(gitDir, { recursive: true, force: true });
    throw new DomainError('git.initFailed', { error: errorMessage(error) });
  }
}

/** Current collection `origin` URL, if configured. */
export async function getCollectionRemote(): Promise<string | undefined> {
  const { root } = collectionPaths();
  if (!(await exists(join(root, '.git')))) return undefined;
  try {
    const remotes = git(['-C', root, 'remote']).split(/\r?\n/).filter(Boolean);
    if (!remotes.includes('origin')) return undefined;
    const url = git(['-C', root, 'remote', 'get-url', 'origin']).trim();
    return url || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Set collection `origin` to a non-empty URL.
 * Initializes the collection Git repo when needed (same as `iskills init` without remote).
 */
export async function configureCollectionRemote(remote: string): Promise<void> {
  const url = remote.trim();
  if (!url) throw new DomainError('git.remoteEmpty');
  await initCollectionGit();
  const { root } = collectionPaths();
  const remotes = git(['-C', root, 'remote']).split(/\r?\n/).filter(Boolean);
  git(['-C', root, 'remote', remotes.includes('origin') ? 'set-url' : 'add', 'origin', url]);
}

/** Remove collection `origin` when present. No-op if the repo or remote is missing. */
export async function clearCollectionRemote(): Promise<void> {
  const { root } = collectionPaths();
  if (!(await exists(join(root, '.git')))) return;
  let remotes: string[] = [];
  try {
    remotes = git(['-C', root, 'remote']).split(/\r?\n/).filter(Boolean);
  } catch {
    return;
  }
  if (!remotes.includes('origin')) return;
  git(['-C', root, 'remote', 'remove', 'origin']);
}

export async function cloneGitSource(input: string): Promise<GitImportContext> {
  const parsed = parseGitSource(input);
  const temporary = await mkdtemp(join(tmpdir(), 'iskills-source-'));
  const repository = join(temporary, 'repository');
  const cloneArgs = ['clone', '--quiet'];
  const isCommitRef = Boolean(parsed.ref && /^[0-9a-f]{7,40}$/i.test(parsed.ref));
  // Collect/import only needs HEAD of the chosen ref. Skip depth for SHA pins
  // so the later checkout can still see that object.
  if (!isCommitRef) cloneArgs.push('--depth', '1');
  if (parsed.ref && !isCommitRef) cloneArgs.push('--branch', parsed.ref);
  let cloneSource = parsed.url;
  if (cloneSource.startsWith('file://')) {
    try {
      cloneSource = fileURLToPath(cloneSource);
    } catch {}
  }
  cloneArgs.push(cloneSource, repository);
  const started = Date.now();
  recordRunLog('info', 'git.clone', 'start', {
    url: parsed.url,
    depth: isCommitRef ? 0 : 1,
    ...(parsed.ref ? { ref: parsed.ref } : {}),
  });
  try {
    git(cloneArgs);
    if (parsed.ref && /^[0-9a-f]{7,40}$/i.test(parsed.ref)) {
      git(['-C', repository, 'checkout', '--quiet', parsed.ref]);
    }
    const commit = git(['-C', repository, 'rev-parse', 'HEAD']);
    recordRunLog('info', 'git.clone', 'ok', { ms: Date.now() - started, commit });
    let branch = '';
    try {
      branch = git(['-C', repository, 'symbolic-ref', '--short', 'HEAD']);
    } catch {}
    const tags = git(['-C', repository, 'tag', '--points-at', 'HEAD'])
      .split(/\r?\n/)
      .filter(Boolean);
    const refType = parsed.ref
      ? /^[0-9a-f]{7,40}$/i.test(parsed.ref)
        ? 'commit'
        : tags.includes(parsed.ref)
          ? 'tag'
          : 'branch'
      : 'branch';
    return {
      temporary,
      repository,
      source: {
        type: 'git',
        url: parsed.url,
        ref: parsed.ref || branch,
        refType,
        commit,
      },
    };
  } catch (error) {
    recordRunLog('error', 'git.clone', errorMessage(error), {
      ms: Date.now() - started,
      url: parsed.url,
    });
    await rm(temporary, { recursive: true, force: true });
    throw new DomainError('git.cloneFailed', { error: errorMessage(error) });
  }
}

async function gitObjectExists(repository: string, object: string): Promise<boolean> {
  try {
    await runGit(['-C', repository, 'cat-file', '-e', object]);
    return true;
  } catch {
    return false;
  }
}

export async function detectRenamedSkillPath(
  repository: string,
  fromCommit: string,
  toCommit: string,
  sourcePath: string
): Promise<string> {
  let output = '';
  try {
    output = await runGit(['-C', repository, 'diff', '--name-status', '-M', fromCommit, toCommit]);
  } catch {
    return sourcePath;
  }
  const skillFile = sourceSkillFile(sourcePath);
  for (const line of output.split(/\r?\n/)) {
    const [status, oldPath, newPath] = line.split('\t');
    if (status?.startsWith('R') && oldPath === skillFile && newPath?.endsWith('/SKILL.md')) {
      return dirname(newPath).split(sep).join('/');
    }
  }
  return sourcePath;
}

async function prepareDirectoryMerge(
  name: string,
  baseSkill: string,
  remoteSkill: string,
  baseNames?: string[],
  remoteNames?: string[],
): Promise<{ workspace: string; conflicted: boolean; sourceNames?: string[] }> {
  const paths = collectionPaths();
  const workspace = join(paths.local, 'conflicts', assertSkillName(name));
  await rm(workspace, { recursive: true, force: true });
  await Promise.all([mkdir(workspace, { recursive: true }), mkdir(paths.local, { recursive: true })]);
  await Promise.all([validateSkillTree(baseSkill), validateSkillTree(remoteSkill)]);
  const metadata = await readMetadata(name);
  const namespace = metadata.namespace;
  let transformed: string | undefined;
  if (namespace) {
    transformed = await mkdtemp(join(paths.local, '.namespace-merge-'));
    const base = join(transformed, 'base');
    const remote = join(transformed, 'remote');
    try {
      await cp(baseSkill, base, { recursive: true });
      await cp(remoteSkill, remote, { recursive: true });
      const mapNames = (names: string[]): Map<string, string> => new Map(uniqueSourceSkillNames(names).map((original) => [original, namespacedSkillName(namespace.name, original)]));
      await transformSkillTree(base, name, mapNames(baseNames ?? namespace.sourceNames));
      await transformSkillTree(remote, name, mapNames(remoteNames ?? namespace.sourceNames));
    } catch (error) {
      await rm(transformed, { recursive: true, force: true });
      throw error;
    }
    baseSkill = base;
    remoteSkill = remote;
  }
  try {
  await copyDirectoryContents(baseSkill, workspace);
  await runGit(['-C', workspace, 'init', '--quiet', '-b', 'base']);
  await runGit(['-C', workspace, 'config', 'user.name', 'Skill Collection']);
  await runGit(['-C', workspace, 'config', 'user.email', 'iskills@localhost']);
  await runGit(['-C', workspace, 'add', '-A']);
  await runGit(['-C', workspace, 'commit', '--quiet', '-m', 'base']);
  const base = await runGit(['-C', workspace, 'rev-parse', 'HEAD']);

  await runGit(['-C', workspace, 'checkout', '--quiet', '-b', 'remote', base]);
  await clearDirectory(workspace, true);
  await copyDirectoryContents(remoteSkill, workspace);
  await runGit(['-C', workspace, 'add', '-A']);
  await runGit(['-C', workspace, 'commit', '--quiet', '--allow-empty', '-m', 'remote']);
  const remote = await runGit(['-C', workspace, 'rev-parse', 'HEAD']);

  await runGit(['-C', workspace, 'checkout', '--quiet', '-b', 'local', base]);
  await clearDirectory(workspace, true);
  await copyDirectoryContents(await requireCollectionSkillPath(name), workspace);
  if (namespace) {
    await rewriteMarkdownSiblingPaths(workspace, legacySiblingPathMapping(namespace.name, baseNames ?? namespace.sourceNames));
  }
  await runGit(['-C', workspace, 'add', '-A']);
  await runGit(['-C', workspace, 'commit', '--quiet', '--allow-empty', '-m', 'local']);

  let conflicted = false;
  try {
    await runGit(['-C', workspace, 'merge', '--quiet', '--no-edit', remote]);
  } catch {
    conflicted = true;
  }
  return { workspace, conflicted, ...(namespace && remoteNames ? { sourceNames: remoteNames } : {}) };
  } finally {
    if (transformed) await rm(transformed, { recursive: true, force: true });
  }
}

let updateWorktreeSeq = 0;

async function removeUpdateWorktrees(repository: string, trees: string[]): Promise<void> {
  for (const tree of trees) {
    try {
      await runGit(['-C', repository, 'worktree', 'remove', '--force', tree]);
    } catch {}
    await rm(tree, { recursive: true, force: true });
  }
}

async function prepareSourceMerge(
  name: string,
  repository: string,
  baseCommit: string,
  latestCommit: string,
  oldPath: string,
  newPath: string
): Promise<{ workspace: string; conflicted: boolean; sourceNames?: string[] }> {
  const token = `${assertSkillName(name)}-${process.pid}-${++updateWorktreeSeq}`;
  const root = dirname(repository);
  const baseTree = join(root, `base-${token}`);
  const remoteTree = join(root, `remote-${token}`);
  const added: string[] = [];
  try {
    await runGit(['-C', repository, 'worktree', 'add', '--quiet', '--detach', baseTree, baseCommit]);
    added.push(baseTree);
    await runGit(['-C', repository, 'worktree', 'add', '--quiet', '--detach', remoteTree, latestCommit]);
    added.push(remoteTree);
    const namespace = (await readMetadata(name)).namespace;
    const baseNames = namespace ? (await discoverSkills(baseTree)).map((skill) => skill.name) : undefined;
    const remoteNames = namespace ? (await discoverSkills(remoteTree)).map((skill) => skill.name) : undefined;
    return await prepareDirectoryMerge(name, join(baseTree, oldPath), join(remoteTree, newPath), baseNames, remoteNames);
  } finally {
    await removeUpdateWorktrees(repository, added);
  }
}

/** Apply source-update conflict workspaces that the user finished resolving. */
export async function finalizeResolvedConflicts(): Promise<void> {
  const state = await readState();
  const remaining = [];
  let finalized = false;
  for (const conflict of state.conflicts) {
    if (conflict.type !== 'source') continue;
    if (!(await exists(conflict.path))) {
      remaining.push(conflict);
      continue;
    }
    let clean = false;
    try {
      const unmerged = git(['-C', conflict.path, 'diff', '--name-only', '--diff-filter=U']);
      const status = git(['-C', conflict.path, 'status', '--porcelain']);
      let mergeInProgress = true;
      try {
        git(['-C', conflict.path, 'rev-parse', '-q', '--verify', 'MERGE_HEAD']);
      } catch {
        mergeInProgress = false;
      }
      clean = !unmerged && !status && !mergeInProgress;
    } catch {}
    if (!clean) {
      remaining.push(conflict);
      continue;
    }
    await installMergedCollectionSkill(conflict.skill, conflict.path, conflict.source, conflict.sourceNames);
    await rm(conflict.path, { recursive: true, force: true });
    if (conflict.baseline) await rm(conflict.baseline, { recursive: true, force: true });
    domainNotify('git.appliedManualUpdate', { skill: conflict.skill });
    finalized = true;
  }
  if (remaining.length !== state.conflicts.length) {
    const latest = await readState();
    latest.conflicts = remaining;
    await writeState(latest);
  }
  if (finalized) await commitCollection('apply resolved source updates');
}

export async function backgroundCollectionSync(): Promise<void> {
  const paths = collectionPaths();
  const lock = join(paths.local, 'git-sync.lock');
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw error;
  }

  let worktree: string | undefined;
  let worktreeRoot: string | undefined;
  try {
    await preparePrivateSkillsForGit(paths.root);
    const remotes = git(['-C', paths.root, 'remote']).split(/\r?\n/).filter(Boolean);
    if (!remotes.includes('origin')) return;
    const branch = git(['-C', paths.root, 'symbolic-ref', '--short', 'HEAD']);
    const localHead = git(['-C', paths.root, 'rev-parse', 'HEAD']);
    git(['-C', paths.root, 'fetch', '--quiet', 'origin']);
    const upstream = `refs/remotes/origin/${branch}`;
    if (!(await gitObjectExists(paths.root, upstream))) {
      await assertPrivateHistorySafe(paths.root, localHead);
      // Push by branch name so `-u` binds the local branch's upstream (hash:ref does not).
      git(['-C', paths.root, 'push', '--quiet', '--no-follow-tags', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
      return;
    }
    const remoteHead = git(['-C', paths.root, 'rev-parse', upstream]);
    if (remoteHead === localHead) return;

    worktreeRoot = await mkdtemp(join(tmpdir(), 'iskills-collection-sync-'));
    worktree = join(worktreeRoot, 'worktree');
    git(['-C', paths.root, 'worktree', 'add', '--quiet', '--detach', worktree, localHead]);
    git(['-C', worktree, 'config', 'user.name', 'Skill Collection']);
    git(['-C', worktree, 'config', 'user.email', 'iskills@localhost']);
    try {
      execFileSync('git', ['-C', worktree, 'merge', '--quiet', '--no-edit', remoteHead], {
        stdio: 'ignore',
      });
    } catch {
      // Leave main tree clean; UI health probe reports live divergence.
      return;
    }

    const mergedHead = git(['-C', worktree, 'rev-parse', 'HEAD']);
    const currentHead = git(['-C', paths.root, 'rev-parse', 'HEAD']);
    const dirty = git([
      '-C',
      paths.root,
      'status',
      '--porcelain',
      '--',
      ...collectionGitStatusPaths(),
    ]);
    if (currentHead !== localHead || dirty) return;
    await assertPrivateHistorySafe(paths.root, mergedHead, remoteHead);
    await assertPrivateTreeSafe(paths.root, mergedHead);
    git(['-C', paths.root, 'merge', '--quiet', '--ff-only', mergedHead]);
    git(['-C', paths.root, 'push', '--quiet', '--no-follow-tags', 'origin', `${mergedHead}:refs/heads/${branch}`]);
  } catch {
    // Soft-fail background sync; no on-disk conflict cache.
  } finally {
    if (worktree && worktreeRoot) {
      try {
        git(['-C', paths.root, 'worktree', 'remove', '--force', worktree]);
      } catch {}
      await rm(worktreeRoot, { recursive: true, force: true });
    }
    await rm(lock, { force: true });
  }
}

interface SkillUpdateClone {
  temporary: string;
  repository: string;
}

export interface UpdateGitSkillOptions {
  /** The source snapshot validated during batch preflight. */
  clone?: SkillUpdateClone;
  confirmDelete?: (links: SkillLink[], skill: Skill) => Promise<boolean>;
  quietDelete?: boolean;
}

export interface GitSkillBatchUpdateOptions extends UpdateGitSkillOptions {
  onProgress?: (skill: Skill, current: number, total: number) => void | Promise<void>;
  onSkill?: (skill: Skill, status: UpdateStatus) => void | Promise<void>;
}

export type GitSkillUpdateOutcome =
  | { skill: Skill; status: UpdateStatus }
  | { skill: Skill; error: unknown };

async function cloneForSkillUpdate(url: string): Promise<SkillUpdateClone> {
  const temporary = await mkdtemp(join(tmpdir(), 'iskills-update-'));
  const repository = join(temporary, 'repository');
  try {
    await runGit(['clone', '--quiet', '--no-checkout', '--', url, repository]);
    return { temporary, repository };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

async function drainUpdateClones(
  clones: Map<string, Promise<SkillUpdateClone>>
): Promise<void> {
  for (const pending of clones.values()) {
    try {
      const clone = await pending;
      await rm(clone.temporary, { recursive: true, force: true });
    } catch {}
  }
}

async function acquireUpdateClone(
  url: string,
  clones: Map<string, Promise<SkillUpdateClone>> | undefined
): Promise<{ clone: SkillUpdateClone; owned: boolean }> {
  if (!clones) {
    return { clone: await cloneForSkillUpdate(url), owned: true };
  }
  let pending = clones.get(url);
  if (!pending) {
    pending = cloneForSkillUpdate(url).catch((error) => {
      clones.delete(url);
      throw error;
    });
    clones.set(url, pending);
  }
  return { clone: await pending, owned: false };
}

async function applyGitSkillUpdate(
  skill: Skill,
  allowDelete: boolean,
  options: UpdateGitSkillOptions,
  clones?: Map<string, Promise<SkillUpdateClone>>
): Promise<UpdateStatus> {
  const metadata = await readMetadata(skill.name);
  const source = metadata.source;
  if (source.type !== 'git' || !source.url || !source.refType || !source.path) return 'unmanaged';
  if (source.refType !== 'branch') return 'pinned';
  const gitSource: GitSource = {
    ...source,
    type: 'git',
    url: source.url,
    refType: source.refType,
    path: source.path,
  };

  const state = await readState();
  if (state.conflicts.some((conflict) => conflict.type === 'source' && conflict.skill === skill.name)) {
    return 'conflict';
  }

  const { clone, owned } = options.clone ? { clone: options.clone, owned: false } : await acquireUpdateClone(gitSource.url, clones);
  const repository = clone.repository;
  try {
    const latestRef = gitSource.ref
      ? `refs/remotes/origin/${gitSource.ref}`
      : 'refs/remotes/origin/HEAD';
    if (!(await gitObjectExists(repository, latestRef)) && gitSource.ref) {
      if (await gitObjectExists(repository, `refs/tags/${gitSource.ref}`)) {
        metadata.source.refType = 'tag';
        await writeMetadata(metadata);
        return 'pinned';
      }
      throw new DomainError('git.branchMissing', { ref: gitSource.ref });
    }
    const latestCommit = await runGit(['-C', repository, 'rev-parse', latestRef]);
    if (gitSource.ref) rememberRemoteBranchHead(gitSource.url, gitSource.ref, latestCommit);
    if (latestCommit === gitSource.commit) return 'unchanged';
    if (gitSource.commit && !(await gitObjectExists(repository, gitSource.commit))) {
      throw new DomainError('git.commitMissing', { commit: gitSource.commit });
    }

    const newPath = gitSource.commit
      ? await detectRenamedSkillPath(
          repository,
          gitSource.commit,
          latestCommit,
          gitSource.path ?? '.'
        )
      : gitSource.path;
    if (!(await gitObjectExists(repository, `${latestCommit}:${sourceSkillFile(newPath ?? '.')}`))) {
      if (!allowDelete) {
        const links = (await readState()).links.filter((link) => link.skill === skill.name);
        if (!options.confirmDelete) {
          throw new DomainError('git.upstreamDeletedNeedsConfirm', { name: skill.name });
        }
        const confirmed = await options.confirmDelete(links, skill);
        if (!confirmed) return 'delete-skipped';
      }
      await removeFromCollection(skill.name, true, options.quietDelete ?? false);
      return 'deleted';
    }

    let merge: { workspace: string; conflicted: boolean; sourceNames?: string[] };
    let baseline: string | undefined;
    if (gitSource.commit) {
      merge = await prepareSourceMerge(
        skill.name,
        repository,
        gitSource.commit,
        latestCommit,
        gitSource.path,
        newPath
      );
    } else {
      baseline = baselinePath(skill.name);
      if (!(await exists(join(baseline, 'SKILL.md')))) {
        throw new DomainError('git.missingBaseline');
      }
      const remoteTree = join(
        dirname(repository),
        `remote-${assertSkillName(skill.name)}-${process.pid}`
      );
      await runGit(['-C', repository, 'worktree', 'add', '--quiet', '--detach', remoteTree, latestCommit]);
      try {
        const remoteNames = (await readMetadata(skill.name)).namespace ? (await discoverSkills(remoteTree)).map((candidate) => candidate.name) : undefined;
        merge = await prepareDirectoryMerge(skill.name, baseline, join(remoteTree, newPath), undefined, remoteNames);
      } finally {
        await removeUpdateWorktrees(repository, [remoteTree]);
      }
    }
    const nextSource: GitSource = {
      ...gitSource,
      ref:
        gitSource.ref ||
        (await runGit(['-C', repository, 'symbolic-ref', '--short', latestRef])).replace('origin/', ''),
      path: newPath,
      commit: latestCommit,
    };
    if (merge.conflicted) {
      const conflict: SourceConflict = {
        type: 'source',
        skill: skill.name,
        path: merge.workspace,
        source: nextSource,
        ...(baseline ? { baseline } : {}),
        ...(merge.sourceNames ? { sourceNames: merge.sourceNames } : {}),
      };
      state.conflicts.push(conflict);
      await writeState(state);
      return 'conflict';
    }

    await installMergedCollectionSkill(skill.name, merge.workspace, nextSource, merge.sourceNames);
    await rm(merge.workspace, { recursive: true, force: true }).catch((error) => domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) }));
    if (baseline) await rm(baseline, { recursive: true, force: true }).catch((error) => domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) }));
    await commitCollection(`update ${skill.name}`);
    return 'updated';
  } finally {
    if (owned) await rm(clone.temporary, { recursive: true, force: true });
  }
}

export async function updateGitSkill(
  skill: Skill,
  allowDelete: boolean,
  options: UpdateGitSkillOptions = {}
): Promise<UpdateStatus> {
  return applyGitSkillUpdate(skill, allowDelete, options);
}

export async function updateGitSkills(
  skills: Skill[],
  allowDelete: boolean,
  options: GitSkillBatchUpdateOptions = {}
): Promise<GitSkillUpdateOutcome[]> {
  const clones = new Map<string, Promise<SkillUpdateClone>>();
  const outcomes: GitSkillUpdateOutcome[] = [];
  try {
    for (const [index, skill] of skills.entries()) {
      await options.onProgress?.(skill, index + 1, skills.length);
      try {
        const status = await applyGitSkillUpdate(skill, allowDelete, options, clones);
        await options.onSkill?.(skill, status);
        outcomes.push({ skill, status });
      } catch (error) {
        if (error instanceof Error && error.name === 'InterruptError') throw error;
        outcomes.push({ skill, error });
      }
    }
    return outcomes;
  } finally {
    await drainUpdateClones(clones);
  }
}

/** Foreground git with captured stderr so DomainError can surface the real failure. */
async function gitForeground(args: string[]): Promise<void> {
  try {
    await runGit(args);
  } catch (error) {
    throw new Error(errorMessage(error));
  }
}

/** Abort leftover rebase from older pull --rebase paths so the main tree is usable again. */
async function abortLeftoverCollectionRebase(root: string): Promise<void> {
  const gitDir = join(root, '.git');
  const inProgress =
    (await exists(join(gitDir, 'rebase-merge'))) ||
    (await exists(join(gitDir, 'rebase-apply')));
  if (!inProgress) return;
  try {
    await gitForeground(['-C', root, 'rebase', '--abort']);
  } catch (error) {
    throw new Error(
      `collection git rebase in progress and could not abort: ${errorMessage(error)}`
    );
  }
}

/**
 * Foreground collection sync: commit pending managed paths, then merge origin in a
 * detached worktree and only ff-only apply to the live tree (same isolation model as
 * background sync). Never runs `pull --rebase` on the main collection, so a conflict
 * cannot leave skills/metadata mid-rebase.
 */
export interface CollectionSyncProgress {
  stages: Record<string, 'committed' | 'unchanged' | 'failed' | 'not-run'>;
  conflicts: string[];
}

async function foregroundCollectionSync(progress?: CollectionSyncProgress): Promise<void> {
  const paths = collectionPaths();
  const root = paths.root;
  const lock = join(paths.local, 'git-sync.lock');
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new DomainError('git.syncFailed', { error: 'sync already in progress' });
    }
    throw error;
  }

  let worktree: string | undefined;
  let worktreeRoot: string | undefined;
  try {
    // Flush local WIP first so dirty skills/metadata never block sync.
    // Skip background child — this call is the sync.
    try {
      await preparePrivateSkillsForGit(root);
      const before = await runGit(['-C', root, 'rev-parse', 'HEAD']);
      await commitCollection('sync pending collection changes', true, false);
      if (progress) progress.stages.commit = before === await runGit(['-C', root, 'rev-parse', 'HEAD']) ? 'unchanged' : 'committed';
    } catch (error) { if (progress) progress.stages.commit = 'failed'; throw error; }
    await abortLeftoverCollectionRebase(root);

    const remotes = (await runGit(['-C', root, 'remote'])).split(/\r?\n/).filter(Boolean);
    if (!remotes.includes('origin')) {
      throw new DomainError('git.syncFailed', { error: 'no origin remote' });
    }

    const branch = await runGit(['-C', root, 'symbolic-ref', '--short', 'HEAD']);
    const localHead = await runGit(['-C', root, 'rev-parse', 'HEAD']);
    try { await gitForeground(['-C', root, 'fetch', 'origin']); if (progress) progress.stages.fetch = 'committed'; }
    catch (error) { if (progress) progress.stages.fetch = 'failed'; throw error; }
    const upstream = `refs/remotes/origin/${branch}`;
    if (!(await gitObjectExists(root, upstream))) {
      // Push by branch name so `-u` binds the local branch's upstream (hash:ref does not).
      try { await assertPrivateHistorySafe(root, localHead); await gitForeground(['-C', root, 'push', '--no-follow-tags', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]); if (progress) progress.stages.push = 'committed'; }
      catch (error) { if (progress) progress.stages.push = 'failed'; throw error; }
      if (progress) progress.stages.merge = 'unchanged';
      return;
    }

    const remoteHead = await runGit(['-C', root, 'rev-parse', upstream]);
    if (remoteHead === localHead) {
      if (progress) { progress.stages.merge = 'unchanged'; progress.stages.push = 'unchanged'; }
      return;
    }

    worktreeRoot = await mkdtemp(join(tmpdir(), 'iskills-collection-sync-'));
    worktree = join(worktreeRoot, 'worktree');
    await runGit(['-C', root, 'worktree', 'add', '--quiet', '--detach', worktree, localHead]);
    await runGit(['-C', worktree, 'config', 'user.name', 'Skill Collection']);
    await runGit(['-C', worktree, 'config', 'user.email', 'iskills@localhost']);
    try {
      await gitForeground(['-C', worktree, 'merge', '--no-edit', remoteHead]);
    } catch {
      if (progress) {
        progress.stages.merge = 'failed';
        progress.conflicts = (await runGit(['-C', worktree, 'diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
      }
      throw new DomainError('git.conflictWithOrigin');
    }

    const mergedHead = await runGit(['-C', worktree, 'rev-parse', 'HEAD']);
    const currentHead = await runGit(['-C', root, 'rev-parse', 'HEAD']);
    const dirty = await runGit([
      '-C',
      root,
      'status',
      '--porcelain',
      '--',
      ...collectionGitStatusPaths(),
    ]);
    if (currentHead !== localHead || dirty) {
      throw new DomainError('git.syncFailed', {
        error: 'collection changed during sync',
      });
    }
    try {
      await assertPrivateHistorySafe(root, mergedHead, remoteHead);
      await assertPrivateTreeSafe(root, mergedHead);
    }
    catch (error) { if (progress) progress.stages.push = 'failed'; throw error; }
    await runGit(['-C', root, 'merge', '--quiet', '--ff-only', mergedHead]);
    if (progress) progress.stages.merge = 'committed';
    try { await gitForeground(['-C', root, 'push', '--no-follow-tags', 'origin', `${mergedHead}:refs/heads/${branch}`]); if (progress) progress.stages.push = 'committed'; }
    catch (error) { if (progress) progress.stages.push = 'failed'; throw error; }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError('git.syncFailed', { error: errorMessage(error) });
  } finally {
    if (worktree && worktreeRoot) {
      try {
        await runGit(['-C', root, 'worktree', 'remove', '--force', worktree], new AbortController().signal);
      } catch {}
      await rm(worktreeRoot, { recursive: true, force: true });
    }
    await rm(lock, { force: true });
  }
}

export async function syncCollection(background: boolean, progress?: CollectionSyncProgress): Promise<void> {
  const { root } = collectionPaths();
  if (!(await exists(join(root, '.git')))) throw new DomainError('git.notARepo');
  if (background) return backgroundCollectionSync();
  return foregroundCollectionSync(progress);
}
