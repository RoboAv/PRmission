// Optional integration test: node --import tsx scripts/codex-smoke.mjs
// Only the Responses endpoint is simulated. The stdio adapter and Codex
// executable are real. No repository files or user credentials enter the job.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'
import { runAppServer } from '../src/execution/codex.ts'
import { agentInfo } from '../src/execution/agents.ts'
import { executable } from '../src/execution/process.ts'

const codex = executable('codex')
const model = 'prmission-local-smoke'
const prompt = 'PRmission synthetic smoke task 5149'
const answer = JSON.stringify({ text: 'ok' })
const events = []
let requests = 0
let apiFailure

function sendResponse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'close',
    'x-request-id': 'req_prmission_local',
  })
  let sequence = 0
  function emit(type, fields) {
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, sequence_number: sequence++, ...fields }) +
        '\n\n',
    )
  }
  const response = {
    id: 'resp_prmission_local',
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model,
    status: 'in_progress',
    output: [],
  }
  const item = {
    id: 'msg_prmission_local',
    type: 'message',
    role: 'assistant',
    status: 'in_progress',
    phase: 'final_answer',
    content: [],
  }
  const pos = { output_index: 0, content_index: 0, item_id: item.id }
  const part = { type: 'output_text', text: answer, annotations: [] }
  const done = { ...item, status: 'completed', content: [part] }
  emit('response.created', { response })
  emit('response.in_progress', { response })
  emit('response.output_item.added', { output_index: 0, item })
  emit('response.content_part.added', { ...pos, part: { ...part, text: '' } })
  emit('response.output_text.delta', { ...pos, delta: answer })
  emit('response.output_text.done', { ...pos, text: answer })
  emit('response.content_part.done', { ...pos, part })
  emit('response.output_item.done', { output_index: 0, item: done })
  emit('response.completed', {
    response: {
      ...response,
      status: 'completed',
      output: [done],
      usage: { input_tokens: 12, output_tokens: 4, total_tokens: 16 },
    },
  })
  res.end()
}

const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url?.split('?')[0] !== '/v1/responses') {
    // No upstream, fallback or redirects, even for optional discovery requests.
    res.writeHead(404).end()
    return
  }
  try {
    requests++
    assert.ok(req.socket.remoteAddress === '127.0.0.1')
    assert.ok(!req.headers.authorization && !req.headers.cookie, 'Unexpected credentials')
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      assert.ok(bytes <= 2_000_000)
      chunks.push(chunk)
    }
    const raw = Buffer.concat(chunks)
    const encoding = req.headers['content-encoding']
    const body = encoding === 'zstd' ? zstdDecompressSync(raw) : encoding === 'gzip' ? gunzipSync(raw) : raw
    const request = JSON.parse(body.toString('utf8'))
    assert.ok(request.model === model, 'Custom provider model was not used')
    assert.ok(request.stream === true)
    assert.equal(request.tools?.length ?? 0, 0, 'Codex exposed tools to the model')
    assert.ok(JSON.stringify(request.input).includes(prompt), 'Missing synthetic task')
    assert.ok(request.text?.format?.schema?.properties?.text?.type === 'string', 'Missing response schema')
    sendResponse(res)
  } catch (error) {
    apiFailure = error
    res.writeHead(400).end('Invalid smoke request')
  }
})

const parent = await realpath(tmpdir())
const root = await mkdtemp(join(parent, 'prmission-codex-smoke-'))
const home = join(root, 'home')
const profile = join(root, 'profile')
const cwd = join(root, 'empty')
try {
  await Promise.all([home, profile, cwd].map((path) => mkdir(path, { mode: 0o700 })))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  await writeFile(
    join(home, 'config.toml'),
    `
model_provider = "prmission_local"
model = "${model}"
web_search = "disabled"
check_for_update_on_startup = false
cli_auth_credentials_store = "file"
chatgpt_base_url = "${base}/backend-api/"
openai_base_url = "${base}/v1"
sandbox_mode = "read-only"
approval_policy = "never"

[analytics]
enabled = false

[feedback]
enabled = false

[features]
apps = false
plugins = false
shell_tool = false
multi_agent = false

[model_providers.prmission_local]
name = "PRmission synthetic local provider"
base_url = "${base}/v1"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
`,
    { encoding: 'utf8', mode: 0o600 },
  )

  // runAppServer spawns the child with the adapter's allowlist. Redirect all
  // profile/config entries on that list, including paths used on Windows.
  Object.assign(process.env, {
    CODEX_HOME: home,
    HOME: profile,
    USERPROFILE: profile,
    USER: 'smoke',
    USERNAME: 'smoke',
    HOMEDRIVE: parse(profile).root.slice(0, -1),
    HOMEPATH: profile.slice(parse(profile).root.length - 1),
    LOCALAPPDATA: profile,
    APPDATA: profile,
    XDG_CONFIG_HOME: profile,
    XDG_DATA_HOME: profile,
    XDG_CACHE_HOME: profile,
    TEMP: profile,
    TMP: profile,
    TMPDIR: profile,
  })
  const agent = { id: 'codex', kind: 'codex', command: codex, name: 'Codex local integration', args: [] }
  const connection = await agentInfo(agent, true)
  assert.ok(connection.available, connection.message)
  assert.match(connection.message, /изоляция подтверждена/)
  assert.equal(requests, 0, 'Connection check must not start a model turn')
  let result
  try {
    result = await runAppServer({
      agent,
      job: { protocol: 'prmission/1', type: 'task', mode: 'research', prompt, files: [] },
      signal: new AbortController().signal,
      cwd,
      timeoutMs: 30_000,
      emit: (e) => events.push(e.type),
    })
  } catch (error) {
    console.error('Events:', events, 'local Responses calls:', requests)
    throw apiFailure ?? error
  }
  if (apiFailure) throw apiFailure
  assert.equal(requests, 1)
  assert.equal(result, 'ok')
  assert.deepEqual(
    events.filter((type) => type !== 'progress'),
    ['thread.started', 'turn.started', 'turn.completed'],
  )
  console.log('Codex app-server · local Responses OK ·', JSON.stringify({ text: result }))
} finally {
  server.closeAllConnections()
  server.close()
  assert.equal(dirname(root), parent)
  assert.match(basename(root), /^prmission-codex-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(await realpath(root), root)
  await rm(root, { recursive: true, maxRetries: 4, retryDelay: 250 })
}
