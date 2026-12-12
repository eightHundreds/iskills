#!/usr/bin/env node
/**
 * Build a disposable iskills collection used only by the README demo recorder.
 * Everything lives under the given directory; the real collection is never read.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'tmp/demo');
const home = join(root, 'home');
const config = join(root, 'config');
const state = join(root, 'state');
const data = join(root, 'data');
const cache = join(root, 'cache');
const project = join(root, 'project');
const collection = join(config, 'iskills');

const skills = [
  {
    name: 'release-notes',
    description: 'Draft release notes from commits and merged pull requests.',
    tags: ['git', 'docs'],
    note: 'Start from the previous tag, group by feature, and keep the summary under 120 words.',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/release-notes' },
  },
  {
    name: 'api-contract-review',
    description: 'Check OpenAPI diffs for breaking changes before a release.',
    tags: ['api', 'review'],
    note: 'Flag removed fields, narrowed enums, and newly required request parameters.',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/api-contract-review' },
  },
  {
    name: 'sql-explain',
    description: 'Read EXPLAIN plans and suggest indexes that match the query shape.',
    tags: ['database', 'performance'],
    note: '',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/sql-explain' },
  },
  {
    name: 'flutter-golden',
    description: 'Capture widget golden screenshots and review pixel diffs.',
    tags: ['flutter', 'testing'],
    note: 'Update goldens only after a human has reviewed the rendered diff.',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/flutter-golden' },
  },
  {
    name: 'docker-size-audit',
    description: 'Audit Dockerfiles for image size and unsafe runtime defaults.',
    tags: ['docker', 'security'],
    note: '',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/docker-size-audit' },
  },
  {
    name: 'copy-polish',
    description: 'Tighten product copy without changing what it promises.',
    tags: ['docs', 'writing'],
    note: 'Prefer concrete verbs. Remove filler. Keep the original claims intact.',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/copy-polish' },
  },
  {
    name: 'migration-plan',
    description: 'Turn schema changes into a reversible, staged migration plan.',
    tags: ['database', 'planning'],
    note: '',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/migration-plan' },
  },
  {
    name: 'incident-timeline',
    description: 'Build a clean incident timeline from logs, alerts, and chat notes.',
    tags: ['ops', 'writing'],
    note: '',
    source: { type: 'git', url: 'https://github.com/example/agent-skills', refType: 'branch', path: 'skills/incident-timeline' },
  },
];

const projectSkill = {
  name: 'repo-conventions',
  description: 'Project-specific coding conventions for this repository.',
};

async function writeSkill(directory, skill) {
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'SKILL.md'),
    `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\nFollow the project conventions and verify the result before reporting success.\n`,
    'utf8'
  );
  await writeFile(join(directory, 'reference.md'), `# ${skill.name}\n\nDemo fixture.\n`, 'utf8');
}

await rm(root, { recursive: true, force: true });
await Promise.all([
  mkdir(home, { recursive: true }),
  mkdir(state, { recursive: true }),
  mkdir(data, { recursive: true }),
  mkdir(cache, { recursive: true }),
  mkdir(project, { recursive: true }),
  mkdir(join(collection, 'metadata'), { recursive: true }),
  mkdir(join(collection, '.local'), { recursive: true }),
]);

for (const skill of skills) {
  await writeSkill(join(collection, 'skills', skill.name), skill);
  const { name, description, tags, note, source } = skill;
  await writeFile(
    join(collection, 'metadata', `${name}.json`),
    `${JSON.stringify({ name, description, tags, note, source }, null, 2)}\n`,
    'utf8'
  );
}

await writeSkill(join(project, '.agents', 'skills', projectSkill.name), projectSkill);
await mkdir(join(project, '.claude', 'skills'), { recursive: true });
await mkdir(join(home, '.codex', 'skills'), { recursive: true });
await mkdir(join(home, '.claude', 'skills'), { recursive: true });

await writeFile(
  join(collection, 'config.json'),
  `${JSON.stringify({ locale: process.env.DEMO_LOCALE ?? 'en', mcpSecretsInGit: false }, null, 2)}\n`,
  'utf8'
);
await writeFile(join(collection, '.gitignore'), '.local/\n.DS_Store\n', 'utf8');

console.log(JSON.stringify({ root, home, config, state, data, cache, project, collection }, null, 2));
