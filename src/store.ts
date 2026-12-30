import { DatabaseSync } from 'node:sqlite'
import { demo, ensure, recordEvent, type Project, type Summary } from './domain'
export class Store {
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY, name TEXT, repo TEXT, branch TEXT, updated TEXT, body TEXT NOT NULL
      );`)
    if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get('demo')) this.save(demo())
    for (const { id } of this.db
      .prepare("SELECT id FROM projects WHERE json_extract(body,'$.busy') != ''")
      .all()) {
      const p = this.open(String(id))
      recordEvent(p, 'Прервано при закрытии', p.busy)
      p.busy = ''
      this.save(p)
    }
  }
  list(): Summary[] {
    return this.db
      .prepare('SELECT id,name,repo,branch,updated FROM projects ORDER BY updated DESC')
      .all() as Summary[]
  }
  open(id: string): Project {
    const row = this.db.prepare('SELECT body FROM projects WHERE id=?').get(id)
    ensure(row, 'Проект не найден.')
    return JSON.parse(String(row.body))
  }
  save(p: Project) {
    const json = JSON.stringify(p)
    this.db
      .prepare('INSERT OR REPLACE INTO projects (id,name,repo,branch,updated,body) VALUES (?,?,?,?,?,?)')
      .run(p.id, p.name, p.repo, p.branch, p.updated, json)
  }
  close() {
    this.db.close()
  }
}
