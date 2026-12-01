import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as readline from 'node:readline';

let outboundReqId = 1;
const pendingClientCalls = new Map();
const activeTurns = new Map();
const inFlightPrompts = new Set();
const sessionCwd = new Map();

const DEFAULT_CONFIG_OPTIONS = [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gemini-pro',
    options: [
      {
        group: 'gemini',
        name: 'Gemini',
        options: [
          { value: 'gemini-pro', name: 'Gemini Pro', description: 'Reasoning model' },
          { value: 'gemini-flash', name: 'Gemini Flash', description: 'Fast model' },
        ],
      },
    ],
  },
  {
    id: 'thought_level',
    name: 'Thinking Level',
    category: 'thought_level',
    type: 'select',
    currentValue: 'medium',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
    ],
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: 'code',
    options: [
      { value: 'ask', name: 'Ask' },
      { value: 'code', name: 'Code' },
    ],
  },
];

let configOptions = structuredClone(DEFAULT_CONFIG_OPTIONS);

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  send({ jsonrpc: '2.0', id, error: { code, message, data } });
}

function sendUpdate(sessionId, update) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId, update },
  });
}

function requestClient(method, params) {
  const id = `srv-${outboundReqId++}`;
  return new Promise((resolve, reject) => {
    pendingClientCalls.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

function pushCommands(sessionId) {
  sendUpdate(sessionId, {
    sessionUpdate: 'available_commands_update',
    availableCommands: [
      { name: 'goal', description: 'Run autonomous goal mode', input: { hint: '<goal>' } },
      { name: 'review', description: '代码审查辅助技能' },
    ],
  });
}

async function handlePrompt(id, params) {
  const { sessionId, prompt } = params;
  if (inFlightPrompts.has(sessionId)) {
    // Mirrors the real agent: a second concurrent prompt is refused.
    sendError(
      id,
      -32603,
      `Can't add this prompt to session ${sessionId}: the running prompt is still active`,
    );
    return;
  }
  inFlightPrompts.add(sessionId);
  const textBlocks = prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const turnState = { cancelled: false, cancelWaiter: null };
  activeTurns.set(sessionId, turnState);

  try {
    if (textBlocks.includes('trigger:crash')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'about to crash' },
      });
      setTimeout(() => {
        process.stderr.write('Simulated worker crash\n');
        process.exit(42);
      }, 30);
      return;
    }

    if (textBlocks.includes('trigger:unknown')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'future_quantum_widget',
        payload: { count: 42 },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'hologram', url: 'https://example.com' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'still alive' },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:permission')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'Need permission to edit' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc-perm-1',
        title: 'Run shell check',
        kind: 'execute',
        status: 'in_progress',
        rawInput: { command: 'echo ok' },
      });

      const permResp = await requestClient('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId: 'tc-perm-1',
          title: 'Run shell check',
          kind: 'execute',
          status: 'pending',
          rawInput: { command: 'echo ok' },
        },
        options: [
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
        ],
      });

      const outcome = permResp?.outcome;
      const approved = outcome?.outcome === 'selected' && outcome?.optionId === 'allow_once';
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc-perm-1',
        status: approved ? 'completed' : 'failed',
        rawOutput: { approved, outcome },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: approved ? 'Approved and executed.' : `Not approved: ${JSON.stringify(outcome)}`,
        },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'usage_update',
        used: 1500,
        size: 1048576,
      });
      sendResult(id, { stopReason: turnState.cancelled ? 'cancelled' : 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:slow')) {
      for (let step = 1; step <= 20; step += 1) {
        if (turnState.cancelled) {
          sendResult(id, { stopReason: 'cancelled' });
          return;
        }
        sendUpdate(sessionId, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `step-${step} ` },
        });
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 40);
          turnState.cancelWaiter = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      sendResult(id, { stopReason: turnState.cancelled ? 'cancelled' : 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:error')) {
      // Fails the prompt without killing the worker. The delay window exists
      // so the client can queue a message (or interrupt) while the failing turn
      // is still in flight; it must be generous enough to survive a loaded
      // event loop, otherwise the tests that rely on it flake.
      await new Promise((resolve) => {
        setTimeout(resolve, 2000);
      });
      sendError(id, -32603, 'Simulated prompt failure');
      return;
    }

    if (textBlocks.includes('trigger:env')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: `HTTPS_PROXY=${process.env.HTTPS_PROXY || ''} AGY_CLI_AUTO_COMPACT_OVERRIDE=${process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE || ''}`,
        },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:link')) {
      // The real path, so the link points at the same place the server does.
      const raw = sessionCwd.get(sessionId) ?? process.cwd();
      let cwd = raw;
      try {
        cwd = fs.realpathSync(raw);
      } catch {
        // Keep the path as it is when it cannot be resolved.
      }
      const file = `${cwd}/docs/readme.md`;
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: `Here is the file: [readme](file://${file}#L2) and [the web](https://example.com/x.ts)`,
        },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:high_usage')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Done with heavy work.' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'usage_update',
        used: 310000,
        size: 1000000,
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (textBlocks.trim() === '/compact') {
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_update',
        compactionId: 'cmp-auto-1',
        status: 'in_progress',
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_update',
        compactionId: 'cmp-auto-1',
        status: 'completed',
        summary: [{ type: 'text', text: 'Auto compacted at turn end.' }],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'usage_update',
        used: 48000,
        size: 1000000,
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (textBlocks.includes('trigger:compact')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_update',
        compactionId: 'cmp-1',
        status: 'in_progress',
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_summary_chunk',
        compactionId: 'cmp-1',
        content: { type: 'text', text: 'Summary of the ' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_summary_chunk',
        compactionId: 'cmp-1',
        content: { type: 'text', text: 'conversation so far.' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'compaction_update',
        compactionId: 'cmp-1',
        status: 'completed',
        summary: [{ type: 'text', text: 'Summary of the conversation so far.' }],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'notice',
        severity: 'warning',
        title: 'Context was compacted',
        description: 'Older turns were summarized.',
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const types = prompt.map((b) => b.type).join(',');
    const resourceInfo = prompt
      .filter((b) => b.type === 'resource')
      .map((b) => b.resource?.text ?? '')
      .join('|');
    sendUpdate(sessionId, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Analyzing request...' },
    });
    sendUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: {
        type: 'text',
        text: `Echo(${types}): ${textBlocks}${resourceInfo ? ` [RES:${resourceInfo}]` : ''}`,
      },
    });
    sendUpdate(sessionId, {
      sessionUpdate: 'usage_update',
      used: 512,
      size: 1048576,
    });
    sendResult(id, { stopReason: 'end_turn' });
  } finally {
    if (activeTurns.get(sessionId) === turnState) {
      activeTurns.delete(sessionId);
    }
    inFlightPrompts.delete(sessionId);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  // Response to server-initiated request
  if ('id' in msg && !('method' in msg)) {
    const waiter = pendingClientCalls.get(msg.id);
    if (waiter) {
      pendingClientCalls.delete(msg.id);
      if ('error' in msg) {
        waiter.reject(new Error(msg.error?.message || 'Client error'));
      } else {
        waiter.resolve(msg.result);
      }
    }
    return;
  }

  // Notification
  if (!('id' in msg) && msg.method === 'session/cancel') {
    const sid = msg.params?.sessionId;
    const turn = activeTurns.get(sid);
    if (turn) {
      turn.cancelled = true;
      turn.cancelWaiter?.();
    }
    return;
  }

  if (!('id' in msg)) return;

  const { id, method, params } = msg;

  if (process.env.MOCK_AUTH_ERROR === '1' && method !== 'initialize') {
    sendError(id, -32000, 'Authentication required: run agy acp --login');
    return;
  }

  switch (method) {
    case 'initialize': {
      sendResult(id, {
        protocolVersion: 1,
        agentInfo: { name: 'Mock ACP Server', version: '0.9.9' },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, embeddedContext: true, audio: false },
          sessionCapabilities: {
            list: {},
            load: {},
            resume: {},
            close: {},
            additionalDirectories: {},
          },
        },
        authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
      });
      break;
    }

    case 'session/list': {
      sendResult(id, {
        sessions: [
          {
            sessionId: 'hist-zero-ts',
            cwd: '/startup/fallback/cwd',
            title: 'Legacy Session',
            updatedAt: '0001-01-01T00:00:00Z',
          },
          {
            sessionId: 'hist-valid',
            cwd: '/startup/fallback/cwd',
            title: 'Recent History',
            updatedAt: '2026-11-18T12:00:00Z',
            additionalDirectories: [],
          },
        ],
      });
      break;
    }

    case 'session/new': {
      const sessionId = `mock-sess-${crypto.randomUUID()}`;
      if (typeof params.cwd === 'string') sessionCwd.set(sessionId, params.cwd);
      sendResult(id, { sessionId, configOptions });
      setImmediate(() => pushCommands(sessionId));
      break;
    }

    case 'session/load': {
      const sid = params.sessionId;
      if (typeof params.cwd === 'string') sessionCwd.set(sid, params.cwd);
      sendUpdate(sid, {
        sessionUpdate: 'user_message_chunk',
        messageId: 'hist-u1',
        content: { type: 'text', text: 'Earlier prompt' },
      });
      sendUpdate(sid, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'Earlier thought' },
      });
      sendUpdate(sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Earlier reply' },
      });
      sendResult(id, { configOptions });
      setImmediate(() => pushCommands(sid));
      break;
    }

    case 'session/set_config_option': {
      configOptions = configOptions.map((opt) =>
        opt.id === params.configId ? { ...opt, currentValue: String(params.value) } : opt,
      );
      sendResult(id, { configOptions });
      break;
    }

    case 'session/prompt': {
      void handlePrompt(id, params);
      break;
    }

    case 'session/close': {
      sendResult(id, {});
      break;
    }

    default: {
      sendError(id, -32601, `Method not found: ${method}`);
      break;
    }
  }
});
