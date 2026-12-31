/**
 * Test-discipline rules for iskills.
 *
 * Each rule encodes a failure mode that already happened once in this repo, so
 * the fix cannot quietly regress. Messages name the replacement API.
 */

const TEST_FILE = /(?:^|\/)test\/.*\.(?:test|spec)\.(?:ts|tsx|mts|cts)$/;
const PTY_DIR = /(?:^|\/)test\/tty\//;
const FS_READ_CALLS = new Set(['readFile', 'readFileSync']);
const EXEC_CALLS = new Set(['execSync', 'execFileSync', 'spawnSync']);
const SLEEP_CALLS = new Set(['setTimeout', 'setInterval']);
const TIMER_MODULES = new Set([
  'timers',
  'timers/promises',
  'node:timers',
  'node:timers/promises',
]);
const GLOBAL_TIMER_HOSTS = new Set(['globalThis', 'global', 'window']);
const TEST_ROOTS = new Set(['test', 'it', 'describe']);
const SOURCE_SCAN_CMD = /\b(?:grep|rg|ag|ack|find|cat)\b/;
const SRC_WORD = /(?:^|[\s'"`/])src(?:\/|[\s'"`]|$)/;
const SKIP_KEYS = new Set(['parent', 'loc', 'range', 'start', 'end']);

function filenameOf(context) {
  return (context.filename ?? context.getFilename?.() ?? '').replace(/\\/g, '/');
}

function calleeName(node) {
  const callee = node.callee;
  if (!callee) return null;
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed) {
    return callee.property?.type === 'Identifier' ? callee.property.name : null;
  }
  return null;
}

/** Depth-first walk that never follows `parent` back up the AST. */
function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return false;
  if (visit(node)) return true;
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (walk(child, visit)) return true;
      }
    } else if (value && typeof value.type === 'string') {
      if (walk(value, visit)) return true;
    }
  }
  return false;
}

function findLiteralMatching(node, pattern) {
  let found = null;
  walk(node, (child) => {
    if (child.type === 'Literal' && typeof child.value === 'string' && pattern.test(child.value)) {
      found = child;
      return true;
    }
    if (child.type === 'TemplateElement' && pattern.test(child.value?.raw ?? '')) {
      found = child;
      return true;
    }
    return false;
  });
  return found;
}

function collectStrings(node) {
  const parts = [];
  walk(node, (child) => {
    if (child.type === 'Literal' && typeof child.value === 'string') {
      parts.push(child.value);
    } else if (child.type === 'TemplateElement' && typeof child.value?.raw === 'string') {
      parts.push(child.value.raw);
    }
    return false;
  });
  return parts;
}

function findRepoSourceReadTarget(arg) {
  if (!arg) return null;

  // Direct relative read: readFile('src/...') or readFile(resolve('src/...'))
  if (arg.type === 'Literal' && typeof arg.value === 'string' && /^\.?\/?src\//.test(arg.value)) {
    return arg;
  }
  if (arg.type === 'CallExpression' && calleeName(arg) === 'resolve' && arg.arguments?.length === 1) {
    const only = arg.arguments[0];
    if (only?.type === 'Literal' && typeof only.value === 'string' && /^\.?\/?src\//.test(only.value)) {
      return only;
    }
  }

  // Traversing out of test/ into repo src/: new URL('...src/...', import.meta.url) or '../src/...'
  let hit = null;
  walk(arg, (child) => {
    if (
      child.type === 'NewExpression' &&
      child.callee?.type === 'Identifier' &&
      child.callee.name === 'URL'
    ) {
      const urlTarget = findLiteralMatching(child.arguments?.[0], /(?:^|\/)src\//);
      if (urlTarget) {
        hit = urlTarget;
        return true;
      }
    }
    if (
      child.type === 'Literal' &&
      typeof child.value === 'string' &&
      /\.\.\/.*src\//.test(child.value)
    ) {
      hit = child;
      return true;
    }
    if (
      child.type === 'TemplateElement' &&
      /\.\.\/.*src\//.test(child.value?.raw ?? '')
    ) {
      hit = child;
      return true;
    }
    return false;
  });
  return hit;
}

function hasConcurrentTestChain(callee) {
  let current = callee;
  let sawConcurrent = false;
  while (current) {
    if (current.type === 'CallExpression') {
      current = current.callee;
      continue;
    }
    if (current.type === 'MemberExpression' && !current.computed) {
      if (current.property?.type === 'Identifier' && current.property.name === 'concurrent') {
        sawConcurrent = true;
      }
      current = current.object;
      continue;
    }
    if (current.type === 'Identifier') {
      return sawConcurrent && TEST_ROOTS.has(current.name);
    }
    return false;
  }
  return false;
}

const noFixedSleep = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Tests must wait on an observable condition, not on a fixed duration.',
    },
    messages: {
      sleep:
        'Fixed-duration waiting makes TUI and CLI tests flaky and slow. Wait on state instead: screen.waitFor()/waitForFrame() for UI, waitUntil() from test/helpers/helpers.ts for processes.',
    },
    schema: [],
  },
  create(context) {
    if (!TEST_FILE.test(filenameOf(context))) return {};
    const bannedLocals = new Set();
    const bannedNamespaces = new Set();
    return {
      ImportDeclaration(node) {
        const source = node.source?.value;
        if (typeof source !== 'string' || !TIMER_MODULES.has(source)) return;
        for (const spec of node.specifiers ?? []) {
          if (
            spec.type === 'ImportSpecifier' &&
            spec.imported?.type === 'Identifier' &&
            SLEEP_CALLS.has(spec.imported.name) &&
            spec.local?.type === 'Identifier'
          ) {
            bannedLocals.add(spec.local.name);
          } else if (
            spec.type === 'ImportNamespaceSpecifier' &&
            spec.local?.type === 'Identifier'
          ) {
            bannedNamespaces.add(spec.local.name);
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (!callee) return;
        if (callee.type === 'Identifier') {
          if (SLEEP_CALLS.has(callee.name) || bannedLocals.has(callee.name)) {
            context.report({ node, messageId: 'sleep' });
          }
          return;
        }
        if (
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property?.type === 'Identifier' &&
          SLEEP_CALLS.has(callee.property.name) &&
          callee.object?.type === 'Identifier' &&
          (GLOBAL_TIMER_HOSTS.has(callee.object.name) || bannedNamespaces.has(callee.object.name))
        ) {
          context.report({ node, messageId: 'sleep' });
        }
      },
    };
  },
};

const noSourceTextAssertions = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Tests must assert observable behaviour, never the text of src/ files.',
    },
    messages: {
      source:
        'Reading src/ text inside a test asserts implementation details, not behaviour. Exercise the module through its public API instead (render a component with withTui, call the exported function, or run the CLI).',
    },
    schema: [],
  },
  create(context) {
    if (!TEST_FILE.test(filenameOf(context))) return {};
    return {
      CallExpression(node) {
        const name = calleeName(node);
        if (!name) return;
        if (FS_READ_CALLS.has(name)) {
          const hit = findRepoSourceReadTarget(node.arguments?.[0]);
          if (hit) {
            context.report({ node: hit, messageId: 'source' });
          }
          return;
        }
        if (EXEC_CALLS.has(name)) {
          const joined = collectStrings(node).join(' ');
          if (SOURCE_SCAN_CMD.test(joined) && SRC_WORD.test(joined)) {
            context.report({ node, messageId: 'source' });
          }
        }
      },
    };
  },
};

const noConcurrentPtyTests = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'PTY tests own a real terminal; they must not be declared concurrent.',
    },
    messages: {
      concurrent:
        'PTY tests spawn Python + the CLI and share terminal state. Register them with ptyTest()/test(); the tty project already serializes files.',
    },
    schema: [],
  },
  create(context) {
    if (!PTY_DIR.test(filenameOf(context))) return {};
    return {
      CallExpression(node) {
        if (hasConcurrentTestChain(node.callee)) {
          context.report({ node, messageId: 'concurrent' });
        }
      },
    };
  },
};

const plugin = {
  meta: { name: 'iskills-test' },
  rules: {
    'no-fixed-sleep': noFixedSleep,
    'no-source-text-assertions': noSourceTextAssertions,
    'no-concurrent-pty-tests': noConcurrentPtyTests,
  },
};

export default plugin;
