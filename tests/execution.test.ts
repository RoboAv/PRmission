import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
  symlink,
  rename,
  unlink,
  chmod,
  stat,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  changes,
  prepare,
  inspectRepo,
  readSource,
  verifyBase,
  stageFile,
  deliver,
  dispose,
  agentInfo,
  runAgent,
  runCheck,
  type Agent,
} from '../src/execution/index.js'
import { parseCommand } from '../src/execution/checks.js'
import { runAppServer } from '../src/execution/codex.js'

const currentFile = 'src/текст 1.js'
const start = 'export const rows = [1, 2]\n'
const finish = 'export const rows = [1]\n'
const signal = new AbortController().signal
const noop = () => {}

async function folder(t: TestContext) {
  const parent = await realpath(tmpdir())
  const dir = await mkdtemp(join(parent, 'prmission-test-'))
  t.after(async () => {
    assert.equal(dirname(dir), parent)
    assert.match(basename(dir), /^prmission-test-[a-zA-Z0-9]{6}$/)
    assert.equal(await realpath(dir), dir)
    await rm(dir, { recursive: true, maxRetries: 4 })
  })
  return dir
}
async function fixture(t: TestContext) {
  const folderPath = await folder(t)
  const repo = join(folderPath, 'Проверка Git')
  const work = join(folderPath, 'Рабочие копии')
  await mkdir(join(repo, 'src'), { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), ...args],
      { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
    )
  git('init', '--quiet', '-b', 'main')
  git('config', 'user.name', 'PRmission Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgSign', 'false')
  git('config', 'core.autocrlf', 'false')
  await writeFile(join(repo, currentFile), start)
  await writeFile(join(repo, 'other.txt'), 'initial\n')
  await writeFile(join(repo, 'remove.txt'), 'delete me\n')
  await writeFile(join(repo, '.gitignore'), 'ignored.txt\n')
  await writeFile(join(repo, 'ignored.txt'), 'ignored\n')
  await writeFile(join(repo, '.env'), 'EXAMPLE=test\n')
  git('add', '--all')
  git('commit', '--quiet', '-m', 'Test fixture')
  const index = () => readFile(join(repo, '.git', 'index'))
  return { folderPath, repo, work, git, index }
}

test('Изолированная копия, работа со снимком, diff, перенос и индекс', async (t) => {
  const { repo, work, index, git } = await fixture(t)
  const info = await inspectRepo(repo)
  assert.equal(info.dirty, false)
  assert.equal(info.branch, 'main')
  assert.ok(info.files.includes(currentFile))
  assert.ok(!info.files.includes('.env'))
  await writeFile(join(repo, 'other.txt'), 'staged\n')
  git('add', 'other.txt')
  await writeFile(join(repo, 'other.txt'), 'not staged\n')
  await writeFile(join(repo, 'new file.txt'), 'not tracked\n')
  const staged = await index()
  assert.equal((await inspectRepo(repo)).dirty, true)
  const ws = await prepare(repo, 'working', work)
  assert.ok(ws.files.includes('new file.txt'))
  assert.ok(!ws.files.includes('ignored.txt'))
  assert.ok(ws.excluded.includes('.env'))
  await verifyBase(ws)
  assert.equal(await readSource(ws.path, 'other.txt'), 'not staged\n')
  assert.deepEqual(await changes(ws), [])
  await assert.rejects(stageFile(ws, currentFile, finish, 'obsolete'), /изменился/)
  await stageFile(ws, currentFile, finish, start)
  await stageFile(ws, 'src/new.js', 'new\n', '')
  await unlink(join(ws.path, 'remove.txt'))
  assert.equal(await readSource(repo, currentFile), start)
  const patch = await changes(ws)
  assert.deepEqual(patch.map((c) => c.kind).sort(), ['added', 'deleted', 'modified'])
  assert.match(patch.find((c) => c.path === currentFile)!.diff, /\+export const rows = \[1\]/)
  await deliver(ws, 'apply', '', structuredClone(patch))
  assert.equal(await readSource(repo, currentFile), finish)
  assert.equal(await readSource(repo, 'src/new.js'), 'new\n')
  assert.equal(await readSource(repo, 'other.txt'), 'not staged\n')
  assert.equal(await readSource(repo, 'new file.txt'), 'not tracked\n')
  await assert.rejects(readSource(repo, 'remove.txt'))
  assert.deepEqual(await index(), staged)
  await assert.rejects(verifyBase(ws), /изменился/)
  await assert.rejects(dispose({ ...ws, path: repo }))
  await dispose(ws)
  await assert.rejects(stat(ws.path))
  assert.equal(await readSource(repo, currentFile), finish)
})

test('Ветка на HEAD создаётся без переключения, местных правок и подмены индекса', async (t) => {
  const { repo, work, index, git } = await fixture(t)
  await writeFile(join(repo, 'other.txt'), 'mine\n')
  git('add', 'other.txt')
  const staged = await index()
  const ws = await prepare(repo, 'head', work)
  assert.equal(await readSource(ws.path, 'other.txt'), 'initial\n')
  await stageFile(ws, currentFile, finish, start)
  await stageFile(ws, 'new.ts', 'export {}\n', '')
  await unlink(join(ws.path, 'remove.txt'))
  const patch = await changes(ws)
  await deliver(ws, 'branch', 'prmission/проверка', patch)
  assert.equal(git('branch', '--show-current').trim(), 'main')
  assert.equal(git('show', 'prmission/проверка:' + currentFile), finish)
  assert.equal(git('show', 'prmission/проверка:other.txt'), 'initial\n')
  assert.equal(git('show', 'prmission/проверка:new.ts'), 'export {}\n')
  assert.equal(git('ls-tree', 'prmission/проверка', '--', 'remove.txt'), '')
  assert.equal(await readSource(repo, currentFile), start)
  assert.equal(await readSource(repo, 'other.txt'), 'mine\n')
  assert.deepEqual(await index(), staged)
  await assert.rejects(deliver(ws, 'branch', 'prmission/проверка', patch))
  await assert.rejects(deliver(ws, 'branch', '../invalid', patch))
})

test('Снимок с местными правками проверяется на независимой основе до публикации ветки', async (t) => {
  const { repo, work, git } = await fixture(t)
  await writeFile(join(repo, 'other.txt'), 'private\n')
  const ws = await prepare(repo, 'working', work)
  await stageFile(ws, currentFile, finish, start)
  const patch = await changes(ws)
  await assert.rejects(deliver(ws, 'branch', 'checked', patch), /нужна проверка/)
  await assert.rejects(deliver(ws, 'branch', 'checked', patch, ['node -e "process.exit(1)"']), /не прошла/)
  await deliver(ws, 'branch', 'checked', patch, [
    "node -e \"if(!require('fs').readFileSync('other.txt','utf8').startsWith('initial'))process.exit(1)\"",
  ])
  assert.equal(git('show', 'checked:other.txt'), 'initial\n')
  assert.equal(git('show', 'checked:' + currentFile), finish)
  assert.equal(await readSource(repo, 'other.txt'), 'private\n')
})

test('Подмена принятого diff, правка в том же месте, изменение индекса и ветки останавливают перенос', async (t) => {
  const { repo, git, work } = await fixture(t)
  const ws = await prepare(repo, 'working', work)
  await stageFile(ws, 'other.txt', 'new', 'initial\n')
  await stageFile(ws, currentFile, finish, start)
  const patch = await changes(ws)
  await assert.rejects(deliver(ws, 'apply', '', patch.slice(1)), /наб|Набор/)
  await writeFile(join(ws.path, currentFile), 'unapproved')
  await assert.rejects(deliver(ws, 'apply', '', patch), /принятой версии/)
  await writeFile(join(ws.path, currentFile), finish)
  await writeFile(join(repo, currentFile), 'concurrent edit')
  await assert.rejects(deliver(ws, 'apply', '', patch), /изменился/)
  assert.equal(await readSource(repo, currentFile), 'concurrent edit')
  assert.equal(await readSource(repo, 'other.txt'), 'initial\n')
  git('add', currentFile)
  await writeFile(join(repo, currentFile), start)
  await assert.rejects(verifyBase(ws), /Индекс/)
  await assert.rejects(deliver(ws, 'apply', '', patch), /индекса/)
  git('branch', '-m', 'alternate')
  await assert.rejects(verifyBase(ws), /Ветка/)
})

test('Исключённые файлы, подмена пути, ссылки и смена прав доступа', async (t) => {
  const { repo, work } = await fixture(t)
  const ws = await prepare(repo, 'head', work)
  for (const path of [
    '../other.txt',
    '/other.txt',
    'C:\\other.txt',
    'src/.git/config',
    '.env',
    'src/../x',
    'aux',
    'x:foo',
  ])
    await assert.rejects(stageFile(ws, path, finish, ''))
  if (process.platform !== 'win32') {
    await chmod(join(ws.path, currentFile), 0o755)
    const delta = await changes(ws)
    assert.equal(delta[0].newMode, 0o755)
    await deliver(ws, 'apply', '', delta)
    assert.equal((await stat(join(repo, currentFile))).mode & 0o777, 0o755)
  }
  await rename(join(ws.path, 'src'), join(ws.path, 'old'))
  await symlink(join(repo, 'src'), join(ws.path, 'src'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(stageFile(ws, currentFile, finish, start), /ссылке/)
  await assert.rejects(changes(ws), /ссылке/)
  assert.equal(await readSource(repo, currentFile), start)
})

test('Проверки запускаются без shell в одноразовой копии, различают ошибку и таймаут', async (t) => {
  const { repo, work } = await fixture(t)
  const ws = await prepare(repo, 'head', work)
  assert.deepEqual(parseCommand('node --test "a b.js"'), ['node', '--test', 'a b.js'])
  assert.throws(() => parseCommand('node --version && echo ooops'))
  const ok = await runCheck(
    ws,
    "node -e \"require('fs').writeFileSync('artifact.txt','ok'); console.log('hello')\"",
    signal,
    noop,
  )
  assert.equal(ok.status, 'passed', ok.output)
  assert.match(ok.output, /hello/)
  const rewritten = await runCheck(
    ws,
    "node -e \"require('fs').writeFileSync('other.txt','changed')\"",
    signal,
    noop,
  )
  assert.equal(rewritten.status, 'unknown')
  assert.match(rewritten.output, /изменила/)
  assert.deepEqual(await changes(ws), [])
  assert.equal((await runCheck(ws, 'node -e "process.exit(1)"', signal, noop)).status, 'failed')
  assert.equal(
    (await runCheck(ws, 'node -e "setTimeout(()=>{},10000)"', signal, noop, 100)).status,
    'unknown',
  )
  assert.equal((await runCheck(ws, 'missing-prmission-program', signal, noop)).status, 'unknown')
  assert.equal((await runCheck(ws, 'node --version', AbortSignal.abort(), noop)).status, 'unknown')
})

async function externalAgent(parent: string): Promise<Agent> {
  const fixturePath = join(parent, 'agent.cjs')
  await writeFile(
    fixturePath,
    [
      'const send = o => console.log(JSON.stringify(o));',
      'const mode = process.argv[2];',
      "if (process.argv.includes('--prmission-info')) {",
      " send({protocol:'prmission/1', version:'1.0', access:mode==='unsafe'?'direct':'proposals', modes:['research','implement']});",
      '} else {',
      " const job = JSON.parse(require('fs').readFileSync(0, 'utf8'));",
      " if (require('fs').existsSync('other.txt') || job.files.some(f=>f.path==='.env')) process.exit(3);",
      " send({type:'progress',message:'running'});",
      " if (mode==='permission') send({type:'permission',action:'write'});",
      " else if (mode==='wait') setTimeout(()=>{},30000);",
      " else if(job.mode==='research') send({type:'result',value:{answer:job.files[0].editable?'write':'read'}});",
      " else send({type:'result',value:{text:'Completed',files:[{path:job.files[0].path,content:job.files[0].content+'// new'},{path:mode==='outside'?'other.txt':'src/test.js',content:'demo'}]}});",
      '}',
    ].join('\n'),
  )
  return {
    id: 'external',
    name: 'Fixture',
    kind: 'external',
    command: process.execPath,
    args: [fixturePath, 'normal'],
  }
}

test('Второй адаптер, контроль возможностей, отказ в расширении прав и остановка', async (t) => {
  const { repo, work, folderPath, index } = await fixture(t)
  const ws = await prepare(repo, 'head', work)
  const originalIndex = await index()
  const agent = await externalAgent(folderPath)
  const withMode = (mode: string) => ({ ...agent, args: [agent.args[0], mode] })
  const task = {
    mode: 'implement' as const,
    prompt: 'CSV',
    allowedFiles: [currentFile, 'src/test.js'],
    timeoutMs: 5000,
  }
  assert.equal((await agentInfo(agent)).available, true)
  assert.equal((await agentInfo(withMode('unsafe'))).available, false)
  await assert.rejects(
    runAgent(agent, ws, { ...task, mode: 'plan', allowedFiles: [] }, signal, noop),
    /режим/,
  )
  const research = await runAgent(
    agent,
    ws,
    {
      ...task,
      mode: 'research',
      allowedFiles: [currentFile],
      schema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] },
    },
    signal,
    noop,
  )
  assert.equal(JSON.parse(research.text).answer, 'read')
  await assert.rejects(runAgent(withMode('permission'), ws, task, signal, noop), /отклонён/)
  await assert.rejects(
    runAgent(withMode('outside'), ws, { ...task, contextFiles: ['other.txt'] }, signal, noop),
    /области/,
  )
  const controller = new AbortController()
  await assert.rejects(
    runAgent(withMode('wait'), ws, task, controller.signal, (e) => {
      if (e.type === 'progress') controller.abort()
    }),
    /отменена/,
  )
  assert.deepEqual(await changes(ws), [])
  assert.equal((await runAgent(agent, ws, task, signal, noop)).text, 'Completed')
  assert.equal((await changes(ws)).length, 2)
  assert.equal(await readSource(repo, currentFile), start)
  assert.deepEqual(await index(), originalIndex)
})

test('Codex App Server по stdio: рукопожатие, read-only, отказ, отмена, структурированный ответ', async (t) => {
  const cwd = await folder(t)
  const script = join(cwd, 'codex.cjs')
  await writeFile(
    script,
    [
      'const mode = process.argv[2], send = o => console.log(JSON.stringify(o));',
      'const emit = (method, params) => send({method,params});',
      'const reply = (id,result) => send({id,result});',
      'let ready = false;',
      "require('readline').createInterface({input:process.stdin}).on('line',line=>{",
      ' const {method,params,id}=JSON.parse(line);',
      " if(method==='initialize'){if(!params.capabilities?.experimentalApi) process.exit(7);reply(id,{userAgent:'fake'});}",
      " if(method==='initialized') ready=true;",
      " if(method==='thread/start'){",
      "   if(!ready||!params.ephemeral||params.sandbox||params.approvalPolicy!=='never')process.exit(8);",
      '   if(!params.isolatedDynamicTools||params.environments.length||params.dynamicTools.length||!params.baseInstructions)process.exit(10);',
      '   const p=params.config.permissions[params.permissions];',
      "   if(!p||p.network.enabled!==false||p.filesystem[params.cwd]!=='read'||Object.keys(p.filesystem).length!==1)process.exit(11);",
      "   const activePermissionProfile={id:mode==='wrongProfile'?':workspace':params.permissions,extends:null};",
      "   reply(id,{thread:{id:'A',ephemeral:true},approvalPolicy:'never',activePermissionProfile,",
      "     isolatedDynamicTools: mode!=='tools',runtimeWorkspaceRoots:mode==='extraRoot'?['/']:[],",
      "     sandbox:{networkAccess:mode==='network',type:mode==='unsafe'?'workspaceWrite':'readOnly'}});",
      ' }',
      " if(method==='turn/start'){",
      "   if('sandboxPolicy' in params||'permissions' in params||'cwd' in params||params.outputSchema.type!=='object')process.exit(9);",
      "   reply(id,{turn:{id:'B',status:'inProgress'}});",
      "   if(mode==='permission') return send({id:22,method:'item/fileChange/requestApproval',params:{threadId:'A'}});",
      "   if(mode==='wait') return;",
      "   if(mode==='disconnect')process.exit(6);",
      "   emit('item/completed',{threadId:'A',turnId:'B',item:{type:'agentMessage',phase:'commentary',text:'intermediate'}});",
      "   emit('item/completed',{threadId:'A',turnId:'B',item:{type:'agentMessage',phase:'final_answer',text:JSON.stringify({text:'ok'})}});",
      "   emit('turn/completed',{threadId:'A',turn:{id:'B',status:'completed'}});",
      ' }',
      " if(method==='turn/interrupt'&&params.turnId==='B') require('fs').writeFileSync('interrupt','yes');",
      '});',
    ].join('\n'),
  )
  const invoke = (mode: string, c = new AbortController()) =>
    runAppServer(
      {
        agent: { id: 'codex', kind: 'codex', name: 'Test', command: process.execPath, args: [] },
        job: { protocol: 'prmission/1', type: 'task', prompt: 'test', files: [], mode: 'research' },
        signal: c.signal,
        cwd,
        timeoutMs: 5000,
        emit: (e) => {
          if (mode === 'wait' && e.type === 'turn.started') c.abort()
        },
      },
      [script, mode],
    )
  assert.equal(await invoke('ok'), 'ok')
  for (const mode of ['unsafe', 'wrongProfile', 'network', 'extraRoot', 'tools']) {
    await assert.rejects(invoke(mode), /режим чтения/)
  }
  await assert.rejects(invoke('permission'), /согласованных прав/)
  await assert.rejects(invoke('disconnect'), /прервалось/)
  await assert.rejects(invoke('wait'), /отменена/)
  assert.equal(await readFile(join(cwd, 'interrupt'), 'utf8'), 'yes')
})
