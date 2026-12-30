import type { AgentInfo, Event, Repository } from './execution'
import type { Summary, Project } from './domain'
export interface Bridge {
  list(): Promise<Summary[]>
  open(id: string): Promise<Project>
  pick(): Promise<(Repository & { path: string; name: string }) | null>
  create(name: string, task: string, base: 'head' | 'working'): Promise<Project>
  info(id: string): Promise<AgentInfo>
  read(id: string, path: string): Promise<string>
  act(id: string, action: string, data?: unknown): Promise<Project>
  stop(): Promise<void>
  subscribe(listener: (e: Event) => void): () => void
}
declare global {
  interface Window {
    prm: Bridge
  }
}
