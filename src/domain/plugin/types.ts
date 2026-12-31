import type { RefType } from '../types.js';

export type PluginScope = 'project' | 'global';
export type PluginSourceType = 'git' | 'local' | 'unknown';
export type PluginMcpType = 'stdio' | 'streamable-http' | 'sse';

export interface PluginManifestAuthor {
  name?: string;
  email?: string;
  url?: string;
}

export interface PluginManifest {
  schema: string;
  name: string;
  version?: string;
  description?: string;
  author?: PluginManifestAuthor;
  homepage?: string;
  repository?: string;
  license?: string;
  keywords?: string[];
  extensions?: Record<string, Record<string, unknown>>;
}

export interface PluginSkillComponent {
  name: string;
  description: string;
  path: string;
}

export interface PluginMcpComponent {
  name: string;
  type: PluginMcpType;
  command?: string;
  url?: string;
  envKeys: string[];
  headerKeys: string[];
}

export interface PluginPackage {
  path: string;
  manifest: PluginManifest;
  skills: PluginSkillComponent[];
  mcps: PluginMcpComponent[];
  /** Content identity used for unchanged/stale checks. */
  hash: string;
  /** Non-fatal package problems, using stable reason strings. */
  warnings: string[];
}

export interface PluginSource {
  type: PluginSourceType;
  url?: string;
  ref?: string;
  refType?: RefType;
  commit?: string;
  /** Plugin directory inside the source repository or local source root. */
  path?: string;
}

export interface PluginMetadata {
  name: string;
  description: string;
  tags: string[];
  note: string;
  source: PluginSource;
}

export interface CollectedPlugin extends PluginMetadata {
  path: string;
  version?: string;
  skills: string[];
  mcps: string[];
  hash: string;
}

export interface PluginInstallRecord {
  plugin: string;
  agent: string;
  scope: PluginScope;
  path: string;
  hash: string;
  /** Hash of the materialized target, including native compatibility files. */
  targetHash?: string;
  /** Source directory copied into a shared Agents plugin root (Codex). */
  sourcePath?: string;
  version?: string;
}

export interface PluginLocationEntry {
  plugin: string;
  agent: string;
  scope: PluginScope;
  path: string;
  selector: string;
  version?: string;
  hash?: string;
  /** Collection entry whose package hash matches this installed copy. */
  collected?: string;
}

export interface PluginInstallContext {
  home: string;
  cwd: string;
}

export interface PluginAddTarget {
  agent: string;
  scope: PluginScope;
}

export interface ImportPluginOptions {
  allowReplace?: boolean;
  tags?: string[];
}
