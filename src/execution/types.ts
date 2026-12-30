/** Only structured-clone / SQLite JSON values cross the coordinator boundary. */
export type Agent = {
  id: string
  name: string
  kind: 'codex' | 'external'
  command: string
  args: string[]
}
export type Event = { type: string; message: string }
export type Emit = (event: Event) => void
export type AgentRequest = {
  mode: 'research' | 'requirements' | 'plan' | 'implement'
  prompt: string
  schema?: Record<string, unknown>
  allowedFiles: string[]
  contextFiles?: string[]
  timeoutMs: number
}
export type AgentInfo = {
  available: boolean
  message: string
  version?: string
  modes?: AgentRequest['mode'][]
  adapterVersion?: string
}
export type Repository = {
  branch: string
  head: string
  dirty: boolean
  files: string[]
}
export type Workspace = {
  /** Directory containing the editable isolated copy. */
  path: string
  repo: string
  id: string
  base: 'head' | 'working'
  head: string
  branch: string
  snapshotId: string
  files: string[]
  excluded: string[]
}
export type Change = {
  path: string
  kind: 'added' | 'modified' | 'deleted'
  diff: string
  before: string | null
  after: string | null
  oldMode: number | null
  newMode: number | null
}
export type CheckResult = {
  passed: boolean
  status: 'passed' | 'failed' | 'unknown'
  output: string
}
