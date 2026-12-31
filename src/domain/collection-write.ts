import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import {
  UNTAGGED_SKILL_DIR,
  assertNoTagDirCaseConflict,
  assertSkillName,
  assertTagDirName,
  baselinePath,
  classifyCollectionMatch,
  collectionPaths,
  collectionSkillPath,
  commitCollection,
  copyDirectoryContents,
  ensureCollection,
  errorMessage,
  exists,
  findCollectionSkillPath,
  isBoundGitSource,
  isExactSymlink,
  listCollection,
  listCollectionSkillDirEntries,
  listFlatLegacySkillNames,
  metadataPath,
  moveDirectory,
  pathPresent,
  readMetadata,
  readSkill,
  readState,
  removeEmptySkillBucket,
  requireCollectionSkillPath,
  resolveIdentityPath,
  skillTagDir,
  validateSkillTree,
  writeMetadata,
  writeState,
} from './core.js';
import type {
  CollectionState,
  GitSource,
  Skill,
  SkillLink,
  SkillMetadata,
  SourceConflict,
} from './types.js';
import { DomainError, domainNotify } from './errors.js';
import {
  normalizeNewSkillTagName,
  renameTagInList,
  type TagRenameChange,
  type TagRenameResult,
} from './tags.js';

interface LinkRepoint {
  skill: string;
  path: string;
  oldTarget: string;
  newTarget: string;
  backup: string;
}

/**
 * Atomically update metadata for one or more skills, relocating any skill whose
 * directory bucket (`tags[0]` or `_untagged`) changed and repointing exact symlinks.
 */
export async function updateCollectionSkillMetadataBatch(
  changes: TagRenameChange<SkillMetadata>[]
): Promise<void> {
  if (!changes.length) return;
  const paths = await ensureCollection();
  const state = await readState();

  interface MovePlan {
    index: number;
    before: SkillMetadata;
    after: SkillMetadata;
    oldPath: string;
    newPath: string;
    oldBucket: string;
    newBucket: string;
    staged: string;
  }

  const moves: MovePlan[] = [];
  const targetPaths = new Set<string>();
  const movingFrom = new Set<string>();
  const movingOldBuckets = new Map<string, number>();

  for (const [index, change] of changes.entries()) {
    for (const tag of change.after.tags) assertTagDirName(tag);
    const oldPath = await requireCollectionSkillPath(change.before.name);
    const newPath = collectionSkillPath(change.after.name, change.after.tags);
    if (resolve(oldPath) === resolve(newPath)) continue;
    const oldBucket = basename(dirname(oldPath));
    const newBucket = basename(dirname(newPath));
    movingFrom.add(resolve(oldPath));
    movingOldBuckets.set(oldBucket, (movingOldBuckets.get(oldBucket) ?? 0) + 1);
    const key = resolve(newPath);
    if (targetPaths.has(key)) {
      throw new DomainError('domain.skillExistsInCollection', { name: change.after.name });
    }
    targetPaths.add(key);
    moves.push({
      index,
      before: change.before,
      after: change.after,
      oldPath,
      newPath,
      oldBucket,
      newBucket,
      staged: '',
    });
  }

  if (!moves.length) {
    // Metadata-only update: keep existing atomic rollback semantics.
    const written: SkillMetadata[] = [];
    try {
      for (const change of changes) {
        await writeMetadata(change.after);
        written.push(change.before);
      }
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const before of written.reverse()) {
        try {
          await writeMetadata(before);
        } catch (rollbackError) {
          rollbackErrors.push(errorMessage(rollbackError));
        }
      }
      if (rollbackErrors.length) {
        throw new DomainError('domain.renameTagFailedRollback', {
          error: errorMessage(error),
          rollback: rollbackErrors.join('; '),
        });
      }
      throw error;
    }
    return;
  }

  // Validate case conflicts (ignore buckets that will become completely empty in this batch).
  const vacatedBuckets: string[] = [];
  for (const [bucket, count] of movingOldBuckets) {
    try {
      const entries = await readdir(join(paths.skills, bucket));
      if (entries.length <= count) vacatedBuckets.push(bucket);
    } catch {
      /* ignore missing bucket */
    }
  }
  const checkedBuckets = new Set<string>();
  const batchLower = new Map<string, string>();
  for (const move of moves) {
    const lower = move.newBucket.toLowerCase();
    const seen = batchLower.get(lower);
    if (seen && seen !== move.newBucket) {
      throw new DomainError('domain.tagDirCaseConflict', { tag: move.newBucket, existing: seen });
    }
    batchLower.set(lower, move.newBucket);
    if (!checkedBuckets.has(move.newBucket)) {
      checkedBuckets.add(move.newBucket);
      await assertNoTagDirCaseConflict(paths.skills, move.newBucket, vacatedBuckets);
    }
    const isVacatedCaseOnlyRename =
      move.oldBucket.toLowerCase() === move.newBucket.toLowerCase() &&
      vacatedBuckets.includes(move.oldBucket) &&
      move.before.name === move.after.name;
    if (!movingFrom.has(resolve(move.newPath)) && !isVacatedCaseOnlyRename && (await pathPresent(move.newPath))) {
      throw new DomainError('domain.skillExistsInCollection', { name: move.after.name });
    }
  }

  const moveBySkill = new Map(moves.map((move) => [move.before.name, move]));
  const linkPlan: Array<Omit<LinkRepoint, 'backup'>> = [];
  for (const link of state.links) {
    const move = moveBySkill.get(link.skill);
    if (!move) continue;
    if (await isExactSymlink(link.path, move.oldPath)) {
      linkPlan.push({
        skill: link.skill,
        path: link.path,
        oldTarget: move.oldPath,
        newTarget: move.newPath,
      });
    }
  }

  const temp = await mkdtemp(join(paths.local, '.relocate-'));
  const stagedMoves: MovePlan[] = [];
  const installedMoves: MovePlan[] = [];
  const repointed: LinkRepoint[] = [];
  const writtenMeta: SkillMetadata[] = [];
  const removedEmptyOld = new Set<string>();
  let succeeded = false;
  let rollbackFailed = false;

  try {
    // Phase 1: stage every moving tree out of its old bucket (handles case-only renames on APFS).
    for (const move of moves) {
      const staged = join(temp, `tree-${move.index}`);
      await rename(move.oldPath, staged);
      move.staged = staged;
      stagedMoves.push(move);
    }
    // Remove vacated old buckets before creating case-renamed targets.
    for (const bucket of vacatedBuckets) {
      const oldBucketDir = join(paths.skills, bucket);
      await removeEmptySkillBucket(oldBucketDir);
      removedEmptyOld.add(oldBucketDir);
    }
    // Phase 2: place trees at their new bucket paths.
    for (const move of stagedMoves) {
      await mkdir(dirname(move.newPath), { recursive: true });
      await rename(move.staged, move.newPath);
      installedMoves.push(move);
    }
    // Phase 3: repoint all registered exact symlinks.
    for (const [index, entry] of linkPlan.entries()) {
      const backup = join(temp, `link-${index}`);
      await rename(entry.path, backup);
      try {
        await symlink(entry.newTarget, entry.path, 'dir');
      } catch (error) {
        await rename(backup, entry.path);
        throw error;
      }
      repointed.push({ ...entry, backup });
    }
    // Phase 4: write all updated metadata files.
    for (const change of changes) {
      await writeMetadata(change.after);
      writtenMeta.push(change.before);
    }
    succeeded = true;
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const before of writtenMeta.reverse()) {
      try {
        await writeMetadata(before);
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    for (const link of [...repointed].reverse()) {
      try {
        await rm(link.path, { force: true });
        await rename(link.backup, link.path);
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    for (const move of [...installedMoves].reverse()) {
      try {
        await rename(move.newPath, move.staged);
        await removeEmptySkillBucket(dirname(move.newPath));
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    for (const move of [...stagedMoves].reverse()) {
      try {
        await mkdir(dirname(move.oldPath), { recursive: true });
        await rename(move.staged, move.oldPath);
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    if (rollbackErrors.length) {
      rollbackFailed = true;
      throw new DomainError('domain.renameTagFailedRollback', {
        error: `${errorMessage(error)} (recovery retained at ${temp})`,
        rollback: rollbackErrors.join('; '),
      });
    }
    throw error;
  } finally {
    if (succeeded || !rollbackFailed) {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  for (const move of moves) {
    const dir = dirname(move.oldPath);
    if (!removedEmptyOld.has(dir)) await removeEmptySkillBucket(dir);
  }
}

export async function updateCollectionSkillMetadata(
  before: SkillMetadata,
  after: SkillMetadata
): Promise<void> {
  await updateCollectionSkillMetadataBatch([{ before, after }]);
}

export interface MigratedSkillEntry {
  name: string;
  bucket: string;
  from: string;
  to: string;
}

export interface RepointedLinkEntry {
  skill: string;
  path: string;
  from: string;
  to: string;
}

export interface MigrateSkillsLayoutResult {
  moved: MigratedSkillEntry[];
  repointedLinks: RepointedLinkEntry[];
  committed: boolean;
}

/**
 * Transactional one-time migration from flat `skills/<name>/` to
 * `skills/<first-tag|_untagged>/<name>/`, repointing all registered exact symlinks.
 */
export async function migrateFlatSkillsToTagDirs(
  options: { dryRun?: boolean } = {}
): Promise<MigrateSkillsLayoutResult> {
  const paths = collectionPaths();
  const flatNames = await listFlatLegacySkillNames();
  if (!flatNames.length) {
    return { moved: [], repointedLinks: [], committed: true };
  }

  const state = await readState();
  const flatSet = new Set(flatNames);
  const existingBuckets = new Set<string>();
  for (const entry of await readdir(paths.skills, { withFileTypes: true })) {
    if (!entry.isDirectory() || flatSet.has(entry.name)) continue;
    existingBuckets.add(entry.name);
  }

  const plan: Array<{
    name: string;
    bucket: string;
    from: string;
    to: string;
    staged: string;
  }> = [];
  const plannedLower = new Map<string, string>();
  const plannedDest = new Set<string>();

  for (const name of flatNames) {
    const from = join(paths.skills, name);
    const meta = await readMetadata(name);
    const bucket = skillTagDir(meta.tags);
    const lower = bucket.toLowerCase();
    for (const existing of existingBuckets) {
      if (existing !== bucket && existing.toLowerCase() === lower) {
        throw new DomainError('domain.tagDirCaseConflict', { tag: bucket, existing });
      }
    }
    const seen = plannedLower.get(lower);
    if (seen && seen !== bucket) {
      throw new DomainError('domain.tagDirCaseConflict', { tag: bucket, existing: seen });
    }
    plannedLower.set(lower, bucket);
    const to = join(paths.skills, bucket, name);
    const destKey = resolve(to);
    if (plannedDest.has(destKey)) {
      throw new DomainError('domain.skillExistsInCollection', { name });
    }
    plannedDest.add(destKey);
    // Allow destination only when it lives inside a flat skill being staged out (e.g. name === bucket).
    const insideFlat = flatNames.some((flatName) => {
      const flatRoot = resolve(paths.skills, flatName);
      return destKey === flatRoot || destKey.startsWith(`${flatRoot}${sep}`);
    });
    if (!insideFlat && (await pathPresent(to))) {
      throw new DomainError('domain.skillExistsInCollection', { name });
    }
    plan.push({ name, bucket, from, to, staged: '' });
  }

  const linkPlan: RepointedLinkEntry[] = [];
  for (const link of state.links) {
    const item = plan.find((entry) => entry.name === link.skill);
    if (!item) continue;
    if (await isExactSymlink(link.path, item.from)) {
      linkPlan.push({
        skill: link.skill,
        path: link.path,
        from: item.from,
        to: item.to,
      });
    }
  }

  if (options.dryRun) {
    return {
      moved: plan.map(({ name, bucket, from, to }) => ({ name, bucket, from, to })),
      repointedLinks: linkPlan,
      committed: false,
    };
  }

  await ensureCollection();
  const temp = await mkdtemp(join(paths.local, '.migrate-'));
  const stagedItems: typeof plan = [];
  const installedItems: typeof plan = [];
  const repointed: Array<RepointedLinkEntry & { backup: string }> = [];
  let succeeded = false;
  let rollbackFailed = false;

  try {
    // Phase 1: move every flat dir into temp staging (handles `skills/foo` → `skills/foo/foo` and `skills/_untagged` → `skills/_untagged/_untagged`).
    for (const [index, item] of plan.entries()) {
      const staged = join(temp, `skill-${index}`);
      await rename(item.from, staged);
      item.staged = staged;
      stagedItems.push(item);
    }
    // Phase 2: place every staged tree into `skills/<bucket>/<name>`.
    for (const item of stagedItems) {
      await mkdir(dirname(item.to), { recursive: true });
      await rename(item.staged, item.to);
      installedItems.push(item);
    }
    // Phase 3: repoint all registered exact symlinks.
    for (const [index, link] of linkPlan.entries()) {
      const backup = join(temp, `link-${index}`);
      await rename(link.path, backup);
      try {
        await symlink(link.to, link.path, 'dir');
      } catch (error) {
        await rename(backup, link.path);
        throw error;
      }
      repointed.push({ ...link, backup });
    }
    succeeded = true;
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const link of [...repointed].reverse()) {
      try {
        await rm(link.path, { force: true });
        await rename(link.backup, link.path);
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    for (const item of [...installedItems].reverse()) {
      try {
        await rename(item.to, item.staged);
        await removeEmptySkillBucket(dirname(item.to));
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    for (const item of [...stagedItems].reverse()) {
      try {
        await rename(item.staged, item.from);
      } catch (rollbackError) {
        rollbackErrors.push(errorMessage(rollbackError));
      }
    }
    if (rollbackErrors.length) {
      rollbackFailed = true;
      throw new DomainError('domain.migrateFailedRollback', {
        error: `${errorMessage(error)} (recovery retained at ${temp})`,
        rollback: rollbackErrors.join('; '),
      });
    }
    throw error;
  } finally {
    if (succeeded || !rollbackFailed) {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  const committed = await commitCollection('migrate skills to tag directories');
  return {
    moved: plan.map(({ name, bucket, from, to }) => ({ name, bucket, from, to })),
    repointedLinks: linkPlan,
    committed,
  };
}

export async function renameCollectionTag(
  oldTag: string,
  nextTag: string
): Promise<TagRenameResult> {
  const newTag = normalizeNewSkillTagName(nextTag);
  if (!oldTag || oldTag === newTag) return { updated: 0, committed: true };

  const changes: TagRenameChange<SkillMetadata>[] = [];
  const collection = await listCollection();
  if (collection.some((skill) => skill.namespace?.name === oldTag)) throw new Error('Rename the repository namespace instead of its fixed tag.');
  for (const skill of collection) {
    const before = await readMetadata(skill.name);
    const tags = renameTagInList(before.tags, oldTag, newTag);
    if (!tags) continue;
    changes.push({ before, after: { ...before, tags } });
  }
  if (!changes.length) return { updated: 0, committed: true };

  await updateCollectionSkillMetadataBatch(changes);
  const committed = await commitCollection(`rename skill tag ${oldTag} to ${newTag}`);
  return { updated: changes.length, committed };
}

export async function setSkillPrivate(root: string, name: string, isPrivate: boolean): Promise<void> {
  const { readPrivateSkillNames } = await import('./git.js');
  const skillName = assertSkillName(name);
  const local = join(root, '.local');
  await mkdir(local, { recursive: true });
  const lock = join(local, 'private-skills.lock');
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`timed out waiting for privacy manifest lock: ${lock}`);
      await setTimeout(20);
    }
  }
  try {
    const names = new Set(await readPrivateSkillNames(root));
    if (names.has(skillName) === isPrivate) return;
    if (isPrivate) names.add(skillName);
    else names.delete(skillName);
    const temp = await mkdtemp(join(local, '.private-skills-'));
    try {
      await writeFile(join(temp, 'manifest.json'), `${JSON.stringify([...names].sort(), null, 2)}\n`, 'utf8');
      await rename(join(temp, 'manifest.json'), join(local, 'private-skills.json'));
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  } finally {
    await rm(lock, { recursive: true, force: true }).catch((error) => {
      domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) });
    });
  }
}

export interface ReplacementInput {
  private?: boolean;
  name: string;
  staged: string;
  metadata: SkillMetadata;
  local?: { source: string; selectedPath: string; selectedWasSymlink: boolean };
  /** Defaults to `import ${name}`. */
  commitMessage?: string;
  /** When false, skip post-write Git commit (caller owns the commit point). Default true. */
  commit?: boolean;
}

/**
 * `installed` — write done; if `commit` was true, Git commit also succeeded (or no-op).
 * `installed-uncommitted` — write done but post-write Git commit soft-failed (when commit true).
 * `unchanged` — same-source / already at target.
 */
export type InstallCollectionSkillResult =
  | 'installed'
  | 'installed-uncommitted'
  | 'unchanged';

export interface InstallCollectionSkillInput {
  private?: boolean;
  name: string;
  /** Absolute path of the skill tree to install (copied for remote; moved for local). */
  sourceTree: string;
  metadata: SkillMetadata;
  allowReplace: boolean;
  /** Local origin: move into collection and leave a symlink at origin. */
  local?: {
    originPath: string;
    selectedPath: string;
    selectedWasSymlink: boolean;
  };
  /**
   * When false, skip post-write Git commit for both first install and replace.
   * Default true. Batch import should pass false and commit once at the end.
   */
  commit?: boolean;
  commitMessage?: string;
}

/**
 * Single 收藏夹写入 entry for import: first install or replace.
 * Same-source is a no-op. Callers decide allowReplace after confirm.
 */
export async function installCollectionSkill(
  input: InstallCollectionSkillInput
): Promise<InstallCollectionSkillResult> {
  const skillName = assertSkillName(input.name);
  await ensureCollection();
  const paths = collectionPaths();
  // Canonical name is the install key; never write mismatched metadata files.
  const metadata: SkillMetadata = { ...input.metadata, name: skillName };
  for (const tag of metadata.tags) assertTagDirName(tag);
  const targetBucket = skillTagDir(metadata.tags);
  const existingTarget = await findCollectionSkillPath(skillName);
  const target = collectionSkillPath(skillName, metadata.tags);
  const commitMessage = input.commitMessage ?? `import ${skillName}`;

  if (input.local && resolve(input.sourceTree) !== resolve(input.local.originPath)) {
    throw new DomainError('domain.unsafeSourcePath', { path: input.sourceTree });
  }

  const markPrivate = async (): Promise<InstallCollectionSkillResult> => {
    if (!input.private) return 'unchanged';
    const { readPrivateSkillNames } = await import('./git.js');
    if ((await readPrivateSkillNames(paths.root)).includes(skillName)) return 'unchanged';
    await setSkillPrivate(paths.root, skillName, true);
    if (input.commit !== false && !(await commitCollection(commitMessage))) return 'installed-uncommitted';
    return 'installed';
  };

  if (input.local) {
    const originReal = await resolveIdentityPath(input.local.originPath);
    const existingReal = existingTarget ? await resolveIdentityPath(existingTarget) : undefined;
    const targetReal = await resolveIdentityPath(target);
    if (originReal === targetReal || (existingReal && originReal === existingReal)) {
      return markPrivate();
    }
  }

  await validateSkillTree(input.sourceTree);

  if (existingTarget) {
    const current = await readMetadata(skillName);
    if ((await classifyCollectionMatch(current, metadata)) === 'same-source') {
      return markPrivate();
    }
    if (!input.allowReplace) {
      throw new DomainError('cmd.sameNameExistsReplace', { name: skillName });
    }
    const transaction = await mkdtemp(join(paths.local, `.prepare-${skillName}-`));
    const staged = join(transaction, 'tree');
    try {
      await cp(input.sourceTree, staged, { recursive: true, errorOnExist: true });
      const replacement: ReplacementInput = {
        name: skillName,
        staged,
        metadata,
        commitMessage,
        ...(input.private ? { private: true } : {}),
      };
      if (input.local) {
        replacement.local = {
          source: input.local.originPath,
          selectedPath: input.local.selectedPath,
          selectedWasSymlink: input.local.selectedWasSymlink,
        };
      }
      if (input.commit === false) replacement.commit = false;
      const replaceCommit = await replaceCollectionSkill(replacement);
      if (replaceCommit === 'failed') return 'installed-uncommitted';
    } finally {
      await rm(transaction, { recursive: true, force: true });
    }
    return 'installed';
  }

  await assertNoTagDirCaseConflict(paths.skills, targetBucket);

  // First-time install: tree + metadata + links (+ baseline); optional commit.
  const stateBefore = await readState();
  let sourceMoved = false;
  let linksRegistered = false;
  try {
    await mkdir(dirname(target), { recursive: true });
    if (input.local) {
      await moveDirectory(input.local.originPath, target);
      sourceMoved = true;
      try {
        await symlink(target, input.local.originPath, 'dir');
      } catch (error) {
        await moveDirectory(target, input.local.originPath);
        sourceMoved = false;
        throw error;
      }
    } else {
      await cp(input.sourceTree, target, { recursive: true, errorOnExist: true });
    }

    await writeMetadata(metadata);
    // Align with replace: always clear stale baseline, then recreate when needed.
    await rm(baselinePath(skillName), { recursive: true, force: true });
    if (metadata.source.type === 'git' && !metadata.source.commit) {
      await cp(target, baselinePath(skillName), { recursive: true });
    }
    if (input.local) {
      const links: SkillLink[] = [
        { skill: skillName, path: input.local.originPath, kind: 'origin' },
      ];
      if (input.local.selectedWasSymlink) {
        links.push({
          skill: skillName,
          path: input.local.selectedPath,
          kind: 'dependent',
        });
      }
      await registerCollectionLinks(links);
      linksRegistered = true;
    }
    if (input.private) await setSkillPrivate(paths.root, skillName, true);
    if (input.commit !== false) {
      if (!(await commitCollection(commitMessage))) return 'installed-uncommitted';
    }
  } catch (error) {
    try {
      if (linksRegistered) {
        await writeState(stateBefore);
      }
      if (input.local && sourceMoved) {
        await rm(input.local.originPath, { recursive: true, force: true });
        if (await pathPresent(target)) {
          await moveDirectory(target, input.local.originPath);
        }
      } else if (await pathPresent(target)) {
        await rm(target, { recursive: true, force: true });
      }
      await removeEmptySkillBucket(dirname(target));
      await rm(metadataPath(skillName), { force: true });
      await rm(baselinePath(skillName), { recursive: true, force: true });
    } catch (rollbackError) {
      throw new DomainError('domain.importFailedRollback', {
        error: errorMessage(error),
        rollback: errorMessage(rollbackError),
      });
    }
    throw error;
  }
  return 'installed';
}

export type CreateCollectionSkillResult = {
  path: string;
  /** false when post-write Git commit soft-failed (tree already exists). */
  committed: boolean;
};

/** Creates a minimal collected Skill born in the collection (not an import). */
export async function createCollectionSkill(name: string, options: { private?: boolean } = {}): Promise<CreateCollectionSkillResult> {
  const skillName = assertSkillName(name);
  const paths = await ensureCollection();
  const target = collectionSkillPath(skillName, []);
  if ((await findCollectionSkillPath(skillName)) || (await pathPresent(target))) {
    throw new DomainError('domain.skillExistsInCollection', { name: skillName });
  }
  const metadata = metadataPath(skillName);
  let created = false;
  try {
    await mkdir(dirname(target), { recursive: true });
    // Exclusive create; never clobber.
    try {
      await mkdir(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new DomainError('domain.skillExistsInCollection', { name: skillName });
      }
      throw error;
    }
    created = true;
    await writeFile(
      join(target, 'SKILL.md'),
      `---\nname: ${skillName}\ndescription: \n---\n\n# ${skillName}\n\n`,
      'utf8'
    );
    await writeMetadata({
      name: skillName,
      description: '',
      tags: [],
      note: '',
      source: { type: 'unknown' },
    });
    if (options.private) await setSkillPrivate(paths.root, skillName, true);
  } catch (error) {
    // Only remove what this call created — never rm on pre-existing EEXIST.
    if (created) {
      await rm(target, { recursive: true, force: true }).catch(() => {});
      await removeEmptySkillBucket(dirname(target));
      await rm(metadata, { force: true }).catch(() => {});
    }
    throw error;
  }
  const committed = await commitCollection(`create ${skillName}`);
  return { path: target, committed };
}

/**
 * Collected skill trees under `skills/<bucket>/<name>` that have SKILL.md
 * but no metadata file on disk. Skips directory/frontmatter name mismatches.
 */
export async function listCollectionSkillsMissingMetadata(): Promise<string[]> {
  const entries = await listCollectionSkillDirEntries();
  const missing: string[] = [];
  for (const entry of entries) {
    if (!(await exists(join(entry.path, 'SKILL.md')))) continue;
    let skill;
    try {
      skill = await readSkill(entry.path);
    } catch {
      continue;
    }
    if (skill.name !== entry.name) continue;
    if (await pathPresent(metadataPath(skill.name))) continue;
    missing.push(skill.name);
  }
  return missing.sort((a, b) => a.localeCompare(b));
}

/**
 * Adopt skill trees already under `skills/<bucket>/<name>` by writing
 * create-shaped metadata (`source: unknown`). Derives initial tag from bucket
 * (`_untagged` → `[]`) without guessing provenance.
 */
export async function adoptCollectionSkillsMissingMetadata(
  names?: string[]
): Promise<string[]> {
  const candidates = names ?? (await listCollectionSkillsMissingMetadata());
  const adopted: string[] = [];
  const entries = await listCollectionSkillDirEntries();
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  for (const name of candidates) {
    const skillName = assertSkillName(name);
    const entry = byName.get(skillName);
    if (!entry || !(await exists(join(entry.path, 'SKILL.md')))) continue;
    let skill;
    try {
      skill = await readSkill(entry.path);
    } catch {
      continue;
    }
    if (skill.name !== skillName) continue;
    if (await pathPresent(metadataPath(skillName))) continue;
    const tags = entry.bucket === UNTAGGED_SKILL_DIR ? [] : [assertTagDirName(entry.bucket)];

    await writeMetadata({
      name: skillName,
      description: skill.description,
      tags,
      note: '',
      source: { type: 'unknown' },
    });
    adopted.push(skillName);
  }

  if (adopted.length) {
    await commitCollection(`adopt ${adopted.join(', ')}`);
  }
  return adopted;
}

export type ReplaceCommitResult = 'ok' | 'deferred' | 'failed';

/** Drop source-update conflicts for one skill; callers own workspace cleanup. */
export function dropSourceConflicts(
  state: CollectionState,
  name: string
): { state: CollectionState; dropped: SourceConflict[] } {
  const dropped = state.conflicts.filter(
    (conflict): conflict is SourceConflict =>
      conflict.type === 'source' && conflict.skill === name
  );
  if (!dropped.length) return { state, dropped };
  return {
    state: {
      ...state,
      conflicts: state.conflicts.filter(
        (conflict) => conflict.type !== 'source' || conflict.skill !== name
      ),
    },
    dropped,
  };
}

// Replaces one collected Skill while keeping its tree, metadata, links and baseline coherent.
/** @returns deferred when commit:false; failed when commit soft-failed; ok otherwise. */
export async function replaceCollectionSkill(
  input: ReplacementInput
): Promise<ReplaceCommitResult> {
  const paths = collectionPaths();
  for (const tag of input.metadata.tags) assertTagDirName(tag);
  const oldTarget = await requireCollectionSkillPath(input.name);
  const newTarget = collectionSkillPath(input.name, input.metadata.tags);
  const moving = resolve(oldTarget) !== resolve(newTarget);
  const metadata = metadataPath(input.name);
  const baseline = baselinePath(input.name);
  const transaction = await mkdtemp(join(paths.local, `.replace-${input.name}-`));
  const oldTree = join(transaction, 'old-tree');
  const oldMetadata = join(transaction, 'old-metadata.json');
  const oldBaseline = join(transaction, 'old-baseline');
  const newSource = join(transaction, 'new-source');
  const state = await readState();
  const links = state.links.filter((link) => link.skill === input.name);
  const origin = links.find((link) => link.kind === 'origin');
  const originRestorable = Boolean(origin && (await isExactSymlink(origin.path, oldTarget)));
  const usageToRepoint: Array<{ path: string; backup: string }> = [];
  if (moving) {
    for (const link of links) {
      if (link.kind !== 'usage') continue;
      if (await isExactSymlink(link.path, oldTarget)) {
        usageToRepoint.push({ path: link.path, backup: '' });
      }
    }
    await assertNoTagDirCaseConflict(paths.skills, skillTagDir(input.metadata.tags));
    if (await pathPresent(newTarget)) {
      throw new DomainError('domain.skillExistsInCollection', { name: input.name });
    }
  }
  const hadMetadata = await pathPresent(metadata);
  const hadBaseline = await pathPresent(baseline);
  let sourceMoved = false;
  const repointed: Array<{ path: string; backup: string }> = [];

  try {
    await cp(oldTarget, oldTree, { recursive: true, errorOnExist: true });
    if (hadMetadata) await cp(metadata, oldMetadata, { errorOnExist: true });
    if (hadBaseline) await cp(baseline, oldBaseline, { recursive: true, errorOnExist: true });
  } catch (error) {
    await rm(transaction, { recursive: true, force: true });
    throw error;
  }

  try {
    if (input.local) {
      await moveDirectory(input.local.source, newSource);
      sourceMoved = true;
    }
    if (originRestorable && origin) {
      await rm(origin.path);
      await cp(oldTree, origin.path, { recursive: true, errorOnExist: true });
    }

    await rm(oldTarget, { recursive: true, force: true });
    await mkdir(dirname(newTarget), { recursive: true });
    await moveDirectory(input.staged, newTarget);
    if (input.local) await symlink(newTarget, input.local.source, 'dir');
    if (moving) {
      for (const [index, entry] of usageToRepoint.entries()) {
        const backup = join(transaction, `link-${index}`);
        await rename(entry.path, backup);
        try {
          await symlink(newTarget, entry.path, 'dir');
        } catch (error) {
          await rename(backup, entry.path);
          throw error;
        }
        repointed.push({ path: entry.path, backup });
      }
    }
    await writeMetadata(input.metadata);
    await rm(baseline, { recursive: true, force: true });
    if (input.metadata.source.type === 'git' && !input.metadata.source.commit) {
      await cp(newTarget, baseline, { recursive: true });
    }
    const { state: withoutSourceConflicts, dropped } = dropSourceConflicts(state, input.name);
    const nextState: CollectionState = {
      links: withoutSourceConflicts.links.filter(
        (link) => link.skill !== input.name || link.kind === 'usage'
      ),
      conflicts: withoutSourceConflicts.conflicts,
    };
    if (input.local) {
      nextState.links.push({ skill: input.name, path: input.local.source, kind: 'origin' });
      if (input.local.selectedWasSymlink) {
        nextState.links.push({
          skill: input.name,
          path: input.local.selectedPath,
          kind: 'dependent',
        });
      }
    }
    await writeState(nextState);
    if (input.private) await setSkillPrivate(paths.root, input.name, true);
    let commitResult: ReplaceCommitResult = 'deferred';
    if (input.commit !== false) {
      commitResult = (await commitCollection(input.commitMessage ?? `import ${input.name}`))
        ? 'ok'
        : 'failed';
    }
    if (moving) await removeEmptySkillBucket(dirname(oldTarget));
    for (const conflict of dropped) {
      await rm(conflict.path, { recursive: true, force: true }).catch((error) => {
        domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) });
      });
    }
    await rm(transaction, { recursive: true, force: true }).catch((error) => {
      domainNotify('domain.warnReplaceBackupCleanup', { error: errorMessage(error) });
    });
    if (origin && !originRestorable) {
      domainNotify('domain.warnOriginNotRestored', { path: origin.path });
    }
    return commitResult;
  } catch (error) {
    try {
      if (input.local && sourceMoved) {
        await rm(input.local.source, { recursive: true, force: true });
        await moveDirectory(newSource, input.local.source);
      }
      for (const entry of [...repointed].reverse()) {
        await rm(entry.path, { force: true });
        await rename(entry.backup, entry.path);
      }
      if (moving) {
        await rm(newTarget, { recursive: true, force: true });
        await removeEmptySkillBucket(dirname(newTarget));
      }
      await rm(oldTarget, { recursive: true, force: true });
      await mkdir(dirname(oldTarget), { recursive: true });
      await cp(oldTree, oldTarget, { recursive: true, errorOnExist: true });
      if (hadMetadata) await cp(oldMetadata, metadata, { force: true });
      else await rm(metadata, { force: true });
      await rm(baseline, { recursive: true, force: true });
      if (hadBaseline) await cp(oldBaseline, baseline, { recursive: true });
      await writeState(state);
      if (originRestorable && origin) {
        await rm(origin.path, { recursive: true, force: true });
        await mkdir(resolve(origin.path, '..'), { recursive: true });
        await symlink(oldTarget, origin.path, 'dir');
      }
    } catch (rollbackError) {
      throw new DomainError('domain.importFailedRollback', {
        error: errorMessage(error),
        rollback: errorMessage(rollbackError),
      });
    }
    await rm(transaction, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function registerCollectionLinks(links: SkillLink[]): Promise<void> {
  if (!links.length) return;
  const state = await readState();
  state.links.push(...links);
  await writeState(state);
}

export async function removeCollectionUsage(name: string, from?: string): Promise<number> {
  const state = await readState();
  const collectionTarget = await requireCollectionSkillPath(name);
  const scope = resolve(from || process.cwd());
  const candidates = state.links.filter(
    (link) =>
      link.skill === name &&
      link.kind !== 'origin' &&
      (resolve(link.path) === scope || resolve(link.path).startsWith(`${scope}${sep}`))
  );
  if (!candidates.length) throw new DomainError('domain.noUsageInScope', { name });
  for (const link of candidates) {
    if (!(await isExactSymlink(link.path, collectionTarget))) {
      throw new DomainError('domain.usageNotExpectedLink', { path: link.path });
    }
  }
  for (const link of candidates) await rm(link.path);
  const removed = new Set(candidates.map((link) => resolve(link.path)));
  await writeState({
    ...state,
    links: state.links.filter((link) => !removed.has(resolve(link.path))),
  });
  return candidates.length;
}

export async function removeFromCollection(
  name: string,
  confirmed = false,
  quiet = false
): Promise<void> {
  const paths = collectionPaths();
  const skillPath = await findCollectionSkillPath(assertSkillName(name));
  if (!skillPath || !(await exists(skillPath))) throw new DomainError('domain.notInCollection', { name });
  const state = await readState();
  const links = state.links.filter((link) => link.skill === name);
  const origin = links.find((link) => link.kind === 'origin');
  const originRestorable = Boolean(origin && (await isExactSymlink(origin.path, skillPath)));

  if (!originRestorable && !confirmed) throw new DomainError('domain.removeNeedsConfirm');
  await mkdir(paths.local, { recursive: true });
  const transaction = await mkdtemp(join(paths.local, '.remove-'));
  const staged: Array<{ path: string; backup: string }> = [];
  let restoredOrigin = false;
  const { state: withoutSourceConflicts, dropped } = dropSourceConflicts(state, name);
  try {
    const removals = [skillPath, metadataPath(name), baselinePath(name)];
    for (const link of links) {
      if ((link.kind === 'usage' || link.kind === 'origin' && originRestorable) && await isExactSymlink(link.path, skillPath)) removals.push(link.path);
    }
    // Revalidate before moving the tree; the symlinks become dangling afterwards.
    for (const path of removals) {
      if (!(await pathPresent(path))) continue;
      const backup = join(dirname(path), `.iskills-remove-${process.pid}-${staged.length}`);
      if (await pathPresent(backup)) throw new DomainError('domain.locationChanged', { path: backup });
      await rename(path, backup);
      staged.push({ path, backup });
    }
    if (origin && originRestorable) {
      await moveDirectory(staged[0]!.backup, origin.path);
      restoredOrigin = true;
    }
    await writeState({ ...state, links: state.links.filter((link) => link.skill !== name), conflicts: withoutSourceConflicts.conflicts });
  } catch (error) {
    try {
      if (restoredOrigin && origin) await moveDirectory(origin.path, staged[0]!.backup);
      for (const item of [...staged].reverse()) await rename(item.backup, item.path);
    } catch (rollbackError) {
      throw new DomainError('domain.removeFailedRollback', { error: errorMessage(error), rollback: errorMessage(rollbackError) });
    }
    await rm(transaction, { recursive: true, force: true });
    throw error;
  }
  for (const path of [...staged.map((item) => item.backup), ...dropped.map((conflict) => conflict.path), transaction]) {
    await rm(path, { recursive: true, force: true }).catch((error) => domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) }));
  }
  await removeEmptySkillBucket(dirname(skillPath));
  // Keep privacy protection for any outgoing history that still contains this name.
  const commitOk = await commitCollection(`remove ${name}`);
  // Success lines only after a non-failed commit point (domain-invariants 消息真实性).
  if (origin && !originRestorable) {
    domainNotify('domain.warnOriginNotRestored', { path: origin.path });
  }
  if (!quiet && commitOk) {
    domainNotify(
      originRestorable ? 'domain.removedWithRestore' : 'domain.removed',
      originRestorable && origin ? { name, path: origin.path } : { name },
    );
  }
}

/**
 * Drop Git provenance so the collected skill is no longer tracked for updates.
 * Keeps the skill tree and origin/usage/dependent links.
 */
export async function unbindCollectedSkillSource(name: string): Promise<void> {
  const skillName = assertSkillName(name);
  const skillPath = await findCollectionSkillPath(skillName);
  if (!skillPath || !(await exists(skillPath))) throw new DomainError('domain.notInCollection', { name: skillName });
  const previous = await readMetadata(skillName);
  if (!isBoundGitSource(previous.source)) {
    throw new DomainError('domain.sourceNotBound', { name: skillName });
  }
  const state = await readState();
  const { state: nextState, dropped } = dropSourceConflicts(state, skillName);
  const next: SkillMetadata = { ...previous, source: { type: 'unknown' } };
  let wroteState = false;
  try {
    await writeMetadata(next);
    if (dropped.length) {
      await writeState(nextState);
      wroteState = true;
    }
  } catch (error) {
    try {
      await writeMetadata(previous);
      if (wroteState) await writeState(state);
    } catch (rollbackError) {
      throw new DomainError('domain.unbindFailedRollback', {
        error: errorMessage(error),
        rollback: errorMessage(rollbackError),
      });
    }
    throw error;
  }
  await rm(baselinePath(skillName), { recursive: true, force: true }).catch((error) => domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) }));
  for (const conflict of dropped) {
    await rm(conflict.path, { recursive: true, force: true }).catch((cleanupError) => {
      domainNotify('domain.warnConflictCleanup', { error: errorMessage(cleanupError) });
    });
  }
  await commitCollection(`unbind source ${skillName}`);
}

async function validateMaterializableSkillTree(
  root: string,
  current = root,
  ancestors = new Set<string>()
): Promise<void> {
  const currentReal = await realpath(current);
  if (ancestors.has(currentReal)) {
    throw new DomainError('domain.cyclicSymlink', { path: current });
  }
  const nextAncestors = new Set(ancestors).add(currentReal);
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) {
      let target: string;
      try {
        target = await realpath(path);
      } catch {
        throw new DomainError('domain.unresolvableSymlink', { path });
      }
      if (target !== root && !target.startsWith(`${root}${sep}`)) {
        throw new DomainError('domain.symlinkOutside', { path });
      }
      if ((await lstat(target)).isDirectory()) {
        await validateMaterializableSkillTree(root, target, nextAncestors);
      }
    } else if (entry.isDirectory()) {
      await validateMaterializableSkillTree(root, path, nextAncestors);
    }
  }
}

async function assertMaterializedTree(current: string): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) {
      throw new DomainError('domain.copyStillHasSymlink', { path });
    }
    if (entry.isDirectory()) await assertMaterializedTree(path);
  }
}

async function validateSkillLocations(
  skills: Skill[],
  operation: 'delete' | 'materialize'
): Promise<Map<string, Skill>> {
  const collectionRoot = resolve(collectionPaths().root);
  const unique = new Map<string, Skill>();
  for (const skill of skills) unique.set(resolve(skill.path), skill);

  for (const [path, skill] of unique) {
    if (path === collectionRoot || path.startsWith(`${collectionRoot}${sep}`)) {
      throw new DomainError('domain.cannotOpCollectionByPath', {
        operation: operation === 'delete' ? 'domain.opDelete' : 'domain.opMaterialize',
        path,
      });
    }
    if (!(await pathPresent(path))) throw new DomainError('domain.locationGone', { path });
    let current: Skill;
    try {
      current = await readSkill(path);
    } catch {
      throw new DomainError(
        operation === 'delete' ? 'domain.locationChangedNotDeleted' : 'domain.locationChanged',
        { path }
      );
    }
    if (current.name !== skill.name) {
      throw new DomainError(
        operation === 'delete' ? 'domain.locationChangedNotDeleted' : 'domain.locationChanged',
        { path }
      );
    }
  }
  return unique;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new DomainError('common.interrupted');
  error.name = 'AbortError';
  throw error;
}

export interface MaterializeSkillReferencesOptions {
  signal?: AbortSignal;
  onProgress?: (skill: Skill, current: number, total: number) => void | Promise<void>;
}

interface PreparedMaterialization {
  skill: Skill;
  path: string;
  source: string;
  workspace: string;
  staged: string;
  backup: string;
  replaced: boolean;
}

export async function materializeSkillReferences(
  skills: Skill[],
  options: MaterializeSkillReferencesOptions = {}
): Promise<number> {
  if (!skills.length) return 0;
  const unique = await validateSkillLocations(skills, 'materialize');
  const preflight: Array<{ skill: Skill; path: string; source: string }> = [];
  for (const [path, skill] of unique) {
    throwIfAborted(options.signal);
    if (!(await lstat(path)).isSymbolicLink()) {
      throw new DomainError('domain.notAReference', { path });
    }
    let source: string;
    try {
      source = await realpath(path);
    } catch {
      throw new DomainError('domain.referenceUnresolvable', { path });
    }
    if (!(await lstat(source)).isDirectory()) {
      throw new DomainError('domain.referenceNotDir', { path });
    }
    await validateMaterializableSkillTree(source);
    preflight.push({ skill, path, source });
  }

  const prepared: PreparedMaterialization[] = [];
  let committed = false;
  try {
    for (const [index, input] of preflight.entries()) {
      throwIfAborted(options.signal);
      await options.onProgress?.(input.skill, index + 1, preflight.length);
      throwIfAborted(options.signal);
      const workspace = await mkdtemp(
        join(dirname(input.path), `.iskills-materialize-${basename(input.path)}-`)
      );
      const staged = join(workspace, 'tree');
      const item: PreparedMaterialization = {
        ...input,
        workspace,
        staged,
        backup: join(workspace, 'reference'),
        replaced: false,
      };
      prepared.push(item);
      await cp(input.source, staged, {
        recursive: true,
        dereference: true,
        errorOnExist: true,
      });
      throwIfAborted(options.signal);
      await assertMaterializedTree(staged);
      const copied = await readSkill(staged);
      if (copied.name !== input.skill.name) {
        throw new DomainError('domain.copyNameChanged', { path: input.path });
      }
    }

    const state = await readState();
    const convertedPaths = new Set(prepared.map((item) => resolve(item.path)));
    const convertedOrigins = new Set(
      state.links
        .filter(
          (link) => link.kind === 'origin' && convertedPaths.has(resolve(link.path))
        )
        .map((link) => link.skill)
    );
    const nextLinks = state.links.filter(
      (link) =>
        !convertedPaths.has(resolve(link.path)) &&
        !(link.kind === 'dependent' && convertedOrigins.has(link.skill))
    );
    const stateChanged = nextLinks.length !== state.links.length;
    let stateWriteAttempted = false;

    try {
      for (const item of prepared) {
        throwIfAborted(options.signal);
        await rename(item.path, item.backup);
        try {
          await rename(item.staged, item.path);
          item.replaced = true;
        } catch (error) {
          try {
            await rename(item.backup, item.path);
          } catch (rollbackError) {
            throw new DomainError('domain.materializeFailedRollbackItem', {
              error: errorMessage(error),
              path: item.path,
              rollback: errorMessage(rollbackError),
            });

          }
          throw error;
        }
      }
      throwIfAborted(options.signal);
      if (stateChanged) {
        stateWriteAttempted = true;
        await writeState({ ...state, links: nextLinks });
      }
      committed = true;
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const item of [...prepared].reverse()) {
        if (!item.replaced) continue;
        try {
          await rm(item.path, { recursive: true, force: true });
          await rename(item.backup, item.path);
          item.replaced = false;
        } catch (rollbackError) {
          rollbackErrors.push(`${item.path}: ${errorMessage(rollbackError)}`);
        }
      }
      if (stateWriteAttempted) {
        try {
          await writeState(state);
        } catch (rollbackError) {
          // Technical fragment only — outer DomainError is localized via formatAppError.
          rollbackErrors.push(`state: ${errorMessage(rollbackError)}`);
        }
      }
      if (rollbackErrors.length) {
        throw new DomainError('domain.materializeFailedRollback', {
          error: errorMessage(error),
          rollback: rollbackErrors.join('; '),
        });
      }
      throw error;
    }
  } finally {
    for (const item of prepared) {
      if (committed || !(await pathPresent(item.backup))) {
        await rm(item.workspace, { recursive: true, force: true }).catch((error) => {
          domainNotify('domain.warnMaterializeTempCleanup', { error: errorMessage(error) });
        });
      }
    }
  }
  return prepared.length;
}

export async function removeSkillLocations(skills: Skill[], brokenPaths: string[] = []): Promise<number> {
  const unique = await validateSkillLocations(skills, 'delete');

  for (const [path, skill] of unique) {
    if (skill.fromCollection) {
      const target = await requireCollectionSkillPath(skill.name);
      if (!(await isExactSymlink(path, target))) {
        throw new DomainError('domain.collectionLinkChanged', { path });
      }
    }
  }

  const removed = new Set(unique.keys());
  if (!removed.size && !brokenPaths.length) return 0;
  for (const path of brokenPaths) {
    if (!(await lstat(path)).isSymbolicLink() || await exists(path)) throw new DomainError('domain.locationChanged', { path });
    removed.add(resolve(path));
  }
  const state = await readState();
  const staged: Array<{ path: string; backup: string }> = [];
  try {
    for (const path of removed) {
      const workspace = await mkdtemp(join(dirname(path), '.iskills-uninstall-'));
      const backup = join(workspace, 'old');
      try { await rename(path, backup); }
      catch (error) { await rm(workspace, { recursive: true, force: true }); throw error; }
      staged.push({ path, backup });
    }
    if (state.links.some((link) => removed.has(resolve(link.path)))) await writeState({ ...state, links: state.links.filter((link) => !removed.has(resolve(link.path))) });
  } catch (error) {
    try {
      for (const item of [...staged].reverse()) await rename(item.backup, item.path);
    } catch (rollbackError) { throw new DomainError('domain.uninstallFailedRollback', { error: errorMessage(error), rollback: errorMessage(rollbackError) }); }
    for (const item of staged) await rm(dirname(item.backup), { recursive: true, force: true });
    throw error;
  }
  for (const item of staged) await rm(dirname(item.backup), { recursive: true, force: true }).catch((error) => domainNotify('domain.warnConflictCleanup', { error: errorMessage(error) }));
  return removed.size;
}

export async function installMergedCollectionSkill(
  name: string,
  workspace: string,
  source: GitSource,
  sourceNames?: string[],
): Promise<void> {
  const paths = collectionPaths();
  const skillName = assertSkillName(name);
  const target = await findCollectionSkillPath(skillName);
  if (!target || !(await pathPresent(target))) {
    throw new DomainError('domain.mergeNotValidSkill', { name: skillName });
  }
  await validateSkillTree(workspace);
  const transaction = await mkdtemp(join(paths.local, `.merge-${skillName}-`));
  const staged = join(transaction, 'tree');
  try {
    await mkdir(staged, { recursive: true });
    await copyDirectoryContents(workspace, staged);
    if (!(await exists(join(staged, 'SKILL.md')))) {
      throw new DomainError('domain.mergeNotValidSkill', { name: skillName });
    }
    const metadata = await readMetadata(skillName);
    metadata.description = (await readSkill(staged)).description;
    metadata.source = source;
    if (metadata.namespace && sourceNames) metadata.namespace = { ...metadata.namespace, sourceNames };
    await replaceCollectionSkill({
      name: skillName,
      staged,
      metadata,
      commitMessage: `update ${skillName}`,
    });
  } finally {
    await rm(transaction, { recursive: true, force: true }).catch(() => {});
  }
}
