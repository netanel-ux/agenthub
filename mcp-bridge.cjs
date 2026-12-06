// Agent Hub MCP bridge (stdio, no dependencies).
// Started by Claude Code for every agent; forwards tool calls to the Agent Hub server.
// Gives agents: teamwork (delegate / list_agents), human-in-the-loop (ask_human,
// approval_prompt for sensitive actions), skills (save_skill), vault (vault_get) and activity.
const HUB = process.env.AGENT_HUB_URL;
const TOKEN = process.env.AGENT_HUB_TOKEN;
const AGENT_ID = process.env.AGENT_ID;

const TOOLS = [
  {
    name: 'list_agents',
    description: "List the user's other agents (teammates): name, handle, role summary and whether they are busy. Use before delegating.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'delegate',
    description: "Hand a task to another agent (teammate) and get its result back. Use when part of the work belongs to another agent's role (e.g. code to the developer, ads to the campaign manager). Write the task so it stands on its own — the other agent does not see your conversation. By default waits for the result (can take minutes).",
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Handle, name or id of the teammate (from list_agents)' },
        task: { type: 'string', description: 'Self-contained task description, including all context the teammate needs' },
        wait: { type: 'boolean', description: 'Wait for the result (default true). false = fire and forget.' },
      },
      required: ['agent', 'task'],
    },
  },
  {
    name: 'remind_me',
    description: "Set a reminder for yourself in THIS conversation: at that time you get a message '[⏰ תזכורת…] <note>' and continue. Use it whenever you promise the user to check/follow up later. when = minutes from now (e.g. \"90\") or local date-time \"YYYY-MM-DDTHH:MM\".",
    inputSchema: { type: 'object', properties: { when: { type: 'string' }, note: { type: 'string', description: 'What to check/do then — self-contained' } }, required: ['when', 'note'] },
  },
  {
    name: 'watch_create',
    description: 'Set a watcher: a background check (read-only) of a condition every N minutes; when it becomes true this conversation is told and the user gets a notification. For "tell me when X replies / when CPA > 50 / when the status changes".',
    inputSchema: { type: 'object', properties: { condition: { type: 'string', description: "The condition in the user's words, e.g. 'לירון ענתה בשרשור על הריל'" }, how: { type: 'string', description: 'How to check it: which tool, account/campaign/thread IDs, thresholds' }, every_minutes: { type: 'number', description: 'Default 60, min 15' }, once: { type: 'boolean', description: 'Stop after it fires once (default true)' }, days: { type: 'number', description: 'Keep watching for N days (default 14, max 90)' } }, required: ['condition', 'how'] },
  },
  {
    name: 'thread_start',
    description: "Main chat only: open a thread for one task. A worker copy of you does it in parallel inside this chat; its result comes back to you as a message starting '[עדכון מ-thread'. Returns immediately.",
    inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'Short title (2-6 words, user\'s language)' }, task: { type: 'string', description: 'Self-contained task with all needed context' } }, required: ['title', 'task'] },
  },
  {
    name: 'thread_message',
    description: 'Main chat only: send a follow-up instruction to one of your existing threads (by its id from "Your threads", or part of its title).',
    inputSchema: { type: 'object', properties: { thread: { type: 'string' }, message: { type: 'string' } }, required: ['thread', 'message'] },
  },
  {
    name: 'ask_human',
    description: 'Ask the user and wait for the answer. Use it whenever something that only the user knows is unclear — what they meant, a preference, a business choice, which option, a target/number/recipient/date/account that is not written anywhere. Never guess these. Ask early, before doing the work, with ALL your questions in one call (numbered; offer short options and say which you recommend). Do not ask what a tool, the team facts, the user profile or your notes already answer. Answers are remembered for the whole team.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question, short and clear, in the user\'s language' },
        force: { type: 'boolean', description: 'Ask even though a similar question was answered before (only if the situation changed)' }, options: { type: 'array', items: { type: 'string' }, description: 'Optional quick-reply options' },
      },
      required: ['question'],
    },
  },
  {
    name: 'save_skill',
    description: "Save a reusable skill (procedure) the user taught you, so every agent can use it later. Use when the user explains or demonstrates how to do something and wants it remembered (\"learn how to…\", \"next time do it like this\").",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'kebab-case skill name, e.g. weekly-ads-report' },
        description: { type: 'string', description: 'One sentence: what the skill does and when to use it' },
        instructions: { type: 'string', description: 'Step-by-step Markdown instructions, specific enough to repeat the task exactly' },
      },
      required: ['name', 'description', 'instructions'],
    },
  },
  {
    name: 'vault_get',
    description: "Get a credential the user stored in the Agent Hub vault (API key, password, account ID). Only secrets the user allowed for you are returned. Never print the value back to the user.",
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'hub_activity',
    description: "What the user's agents did recently: finished tasks with short results, failures, and items waiting for the user's approval. Use for briefs and status reports.",
    inputSchema: { type: 'object', properties: { hours: { type: 'number', description: 'Look-back window in hours (default 24)' } } },
  },
  {
    name: 'propose_agent',
    description: "Propose a new standing agent (a teammate with a role) to the user. The user sees a card, can edit it, and approves or declines; waits for the decision. Propose one agent per call, only for a recurring need that no existing agent covers (check list_agents first).",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Agent title in the user\'s language, e.g. "מנהל לידים"' },
        emoji: { type: 'string', description: 'One emoji' },
        handle: { type: 'string', description: 'short latin handle for Slack, e.g. leads' },
        role: { type: 'string', description: 'Full role definition: responsibilities, data sources/connectors/sites, how to work, output format, and rules (what not to do without approval)' },
        model: { type: 'string', enum: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], description: 'opus for complex reasoning/code, sonnet for most roles, haiku for simple high-volume work' },
        chrome: { type: 'boolean', description: 'Needs to work in the browser (sites without an API/connector)' },
        reason: { type: 'string', description: 'Why you suggest it — what you know about the user that motivates it (1-3 sentences, user\'s language)' },
      },
      required: ['name', 'role', 'reason'],
    },
  },
  {
    name: 'group_assign',
    description: "Group chats only: hand a task to another member of this group. Returns immediately; the teammate works on it and their result comes back to you automatically as a new message (so you can end your turn). Write the task so it stands on its own.",
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'Handle or name of the group member' }, task: { type: 'string', description: 'Self-contained task with all the context they need' } }, required: ['agent', 'task'] },
  },
  {
    name: 'group_post',
    description: 'Group chats only: post a short update to the group that everyone (bots and the user) sees — a finding, status, decision, or a question to a teammate. Markdown allowed.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'ask_teammate',
    description: "Ask a teammate (another agent with a different role) a question and get their answer back, usually within a minute or two — while you keep the task. Use it whenever you have even a small doubt a teammate could resolve: a fact or number from their domain, a second opinion on your plan or conclusion, a check on an assumption. They answer read-only from their expertise, memory and tools (they take no actions). Inside a group chat, agent \"all\" asks every other member at once. Write the question so it stands on its own (include the numbers/context they need).",
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'Handle or name of the teammate, or "all" (group chats only)' }, question: { type: 'string', description: 'Self-contained question with the context they need' } }, required: ['agent', 'question'] },
  },
  {
    name: 'recall',
    description: "Search past conversations for something relevant — your own (default) or the whole team's (scope \"team\"). Returns the closest past requests with their answers and dates. Use when the user refers to something earlier (\"like last time\", \"what did we decide about X\", \"the report from last week\") and before redoing work that may already have been done.",
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords: names, campaigns, topics, IDs' }, scope: { type: 'string', enum: ['mine', 'team'] } }, required: ['query'] },
  },
  {
    name: 'follow_up',
    description: "Schedule yourself to come back in N days and check whether something worked (a recommendation, a campaign/budget change, an automation, an outreach). At that time you get the check as a new task: verify the real result, tell the user briefly, and record what you learned. Use it whenever the effect of your work can only be judged later.",
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How many days from now (e.g. 1, 3, 7)' }, check: { type: 'string', description: 'Exactly what to check and how (IDs, metrics, what success looks like)' }, why: { type: 'string', description: 'Context: what was done and what you expect to happen' } }, required: ['days', 'check'] },
  },
  {
    name: 'task_plan',
    description: "Show the user your plan for this task as a live checklist: the goal, what 'done' means, and the steps. Use it for any task with more than ~3 steps, before executing (call it again if you re-plan). Then mark each step with task_step as you go.",
    inputSchema: { type: 'object', properties: { goal: { type: 'string', description: 'One line: what the user will get' }, done_when: { type: 'string', description: 'How you will know it is done and correct' }, unknowns: { type: 'array', items: { type: 'string' }, description: 'What is still unknown and how you will resolve it (tool / teammate / ask the user)' }, steps: { type: 'array', items: { type: 'string' }, description: 'Concrete steps, in order (max 12)' } }, required: ['goal', 'steps'] },
  },
  {
    name: 'task_step',
    description: 'Mark progress on your plan: step number (1-based) and status — "doing" when you start it, "done" when finished AND checked, "skipped" or "blocked" with a short note.',
    inputSchema: { type: 'object', properties: { step: { type: 'number' }, status: { type: 'string', enum: ['doing', 'done', 'skipped', 'blocked'] }, note: { type: 'string', description: 'Optional: a short result or why' } }, required: ['step', 'status'] },
  },
  {
    name: 'teammate_feedback',
    description: "Give a teammate feedback on their work, like a good colleague. kind 'fix': what was wrong or missing and what it should have been — it becomes a lesson in their memory. kind 'praise': what was especially good. Be specific and short.",
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: 'Handle or name of the teammate' }, kind: { type: 'string', enum: ['fix', 'praise'] }, feedback: { type: 'string' } }, required: ['agent', 'kind', 'feedback'] },
  },
  {
    name: 'propose_role_update',
    description: "Propose a sharper role definition for yourself (agent: \"me\") or a teammate, when the current one causes repeated mistakes or confusion (unclear scope, missing rules, the user keeps correcting the same thing). Send the FULL new role text, keeping what works and adding what was learned, plus why. The user reviews, can edit, and approves on a card; you don't wait.",
    inputSchema: { type: 'object', properties: { agent: { type: 'string', description: '"me" or a teammate handle/name' }, role: { type: 'string', description: 'The complete new role text' }, why: { type: 'string', description: 'What problem this fixes, with examples' } }, required: ['agent', 'role', 'why'] },
  },
  {
    name: 'teach_status',
    description: 'Teach-a-Workflow mode only: returns {done, minutes, newNotesFromUser}. Call it every observation round while the user demonstrates a process in Chrome.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_routine',
    description: 'Propose a recurring routine (scheduled task) to the user; they review/edit it on a card and approve or decline. Waits for the decision.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short routine name in the user\'s language' },
        prompt: { type: 'string', description: 'What the agent should do on each run (can reference a saved skill by name, e.g. "/weekly-ads-report")' },
        freq: { type: 'object', description: 'Schedule: {type:"daily", time:"08:00", days:[0..6] (0=Sunday; empty = every day)} or {type:"interval", everyMinutes:N}', properties: { type: { type: 'string', enum: ['daily', 'interval'] }, time: { type: 'string' }, days: { type: 'array', items: { type: 'number' } }, everyMinutes: { type: 'number' } } },
        reason: { type: 'string' },
      },
      required: ['name', 'prompt', 'freq'],
    },
  },
  {
    name: 'suggest',
    description: "Proactively suggest a task to the user (shows as a card on their home screen; they accept it with one click, edit it, or dismiss it). Use for useful things you noticed that someone on the team could take off the user's plate. Does not run anything by itself.",
    inputSchema: { type: 'object', properties: { title: { type: 'string', description: "Short title in the user's language" }, why: { type: 'string', description: 'One sentence: what you saw that makes this worth doing' }, task: { type: 'string', description: 'Full, self-contained instruction for the agent that will do it' }, agent: { type: 'string', description: 'Handle of the teammate who should do it (from list_agents); empty = general agent' }, source: { type: 'string', description: 'email / calendar / slack / activity / goal / other' }, until: { type: 'string', description: 'When this stops being relevant, local time "YYYY-MM-DDTHH:MM" (meeting prep → the meeting start; deadline → the deadline). Leave empty if not time-bound — it then expires after 3 days.' } }, required: ['title', 'task'] },
  },
  {
    name: 'suggest_drop',
    description: "Remove one of the user's open suggestions that is no longer relevant (already done, its time passed, duplicate).",
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string', description: 'Short reason in the user\'s language' } }, required: ['id'] },
  },
  {
    name: 'show_dashboard',
    description: "Show numbers to the user as a clean visual dashboard in the app (instead of a text table). Keep it simple: 2-6 KPI tiles and at most 2 charts, short labels in the user's language. After calling it, write only a 1-3 line takeaway.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What this is, e.g. "Google Ads · נובמבר"' },
        subtitle: { type: 'string', description: 'Optional: period / source, e.g. "1–30.11 · מול אוקטובר"' },
        kpis: { type: 'array', description: 'The headline numbers (first one = the most important)', items: { type: 'object', properties: {
          label: { type: 'string', description: 'Short, e.g. "הוצאה"' },
          value: { type: 'string', description: 'Formatted value, compact: "₪151K", "4,493", "2.37₪", "109%"' },
          delta: { type: 'string', description: 'Optional change, signed: "+12%", "-0.8₪"' },
          vs: { type: 'string', description: 'Optional: compared to what, e.g. "מול אוקטובר"' },
          good: { type: 'boolean', description: 'REQUIRED whenever there is a delta: is this change good for the business? (true=green, false=red). E.g. conversions down → false, cost per conversion up → false, spend flat → omit.' },
          note: { type: 'string', description: 'Optional few words of context' } }, required: ['label', 'value'] } },
        charts: { type: 'array', description: 'Optional, max 2. bar = compare categories, hbar = ranking with long names, line = trend over time', items: { type: 'object', properties: {
          type: { type: 'string', enum: ['bar', 'hbar', 'line'] },
          title: { type: 'string' },
          labels: { type: 'array', items: { type: 'string' }, description: 'Categories or dates (x axis), in order' },
          series: { type: 'array', description: '1-3 series; values are raw numbers aligned with labels', items: { type: 'object', properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } }, required: ['values'] } },
          unit: { type: 'string', description: 'Optional unit symbol, e.g. "₪" or "%"' } }, required: ['labels', 'series'] } },
        takeaway: { type: 'string', description: 'One line: what this means' },
      },
      required: ['title'],
    },
  },
  {
    name: 'goal_update',
    description: "Record progress on one of the user's goals (listed in your instructions with [id]): a short note on what moved, or a blocker. Set done=true only when the goal is actually achieved.",
    inputSchema: { type: 'object', properties: { goal: { type: 'string', description: 'Goal id' }, note: { type: 'string' }, value: { type: 'number', description: 'Optional: the current value of the goal metric, if the goal has one and you measured it' }, done: { type: 'boolean' } }, required: ['goal', 'note'] },
  },
  {
    name: 'approval_prompt',
    description: 'Internal: permission prompt handler used by Agent Hub. Do not call directly.',
    inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name'] },
  },
];

async function hub(op, body) {
  const r = await fetch(`${HUB}/api/bridge/${op}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-agent-app': '1', 'x-bridge-token': TOKEN },
    body: JSON.stringify({ agentId: AGENT_ID, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `hub ${op} failed (${r.status})`);
  return j;
}

// Long waits (a human, or a teammate) come back as {again, id}: keep polling until there is a result.
async function hubWait(op, body) {
  let r = await hub(op, body);
  while (r && r.again) r = await hub('poll', { id: r.id });
  if (r && r.expired) throw new Error('the request expired');
  return r;
}

async function call(name, args = {}) {
  switch (name) {
    case 'approval_prompt': {
      const r = await hubWait('wait', { kind: 'approval', tool_name: args.tool_name, input: args.input || {}, tool_use_id: args.tool_use_id || null });
      const out = r.decision === 'allow'
        ? { behavior: 'allow', updatedInput: r.updatedInput || args.input || {} }
        : { behavior: 'deny', message: r.message || 'The user denied this action. Do not retry it; continue without it or explain what you would have done.' };
      return JSON.stringify(out);
    }
    case 'ask_human': {
      const r = await hubWait('wait', { kind: 'question', question: args.question, options: args.options || [], force: !!args.force });
      if (r.previous) return `You asked the user a very similar question on ${new Date(r.previous.ts).toLocaleDateString('he-IL')}: "${r.previous.q}"\nThe user answered: "${r.previous.a}"\nUse that answer unless the situation clearly changed. If it did change, ask again with ask_human and force: true.`;
      return r.answer ? `The user answered: ${r.answer}` : 'The user dismissed the question without answering. Use your best judgment.';
    }
    case 'remind_me': return (await hub('remind_me', args)).text;
    case 'watch_create': return (await hub('watch_create', args)).text;
    case 'thread_start': return (await hub('thread_start', args)).text;
    case 'thread_message': return (await hub('thread_message', args)).text;
    case 'list_agents': return JSON.stringify((await hub('agents', {})).agents, null, 1);
    case 'delegate': { const r = await hubWait('delegate',{ agent: args.agent, task: args.task, wait: args.wait !== false }); return r.text; }
    case 'save_skill': return (await hub('skill', args)).text;
    case 'vault_get': return (await hub('vault', { name: args.name })).text;
    case 'propose_agent': return (await hubWait('propose', args)).text || 'done';
    case 'propose_routine': return (await hubWait('propose_routine', args)).text || 'done';
    case 'group_assign': return (await hub('group_assign', args)).text;
    case 'group_post': return (await hub('group_post', args)).text;
    case 'recall': return (await hub('recall', args)).text;
    case 'follow_up': return (await hub('follow_up', args)).text;
    case 'task_plan': return (await hub('task_plan', args)).text;
    case 'task_step': return (await hub('task_step', args)).text;
    case 'teammate_feedback': return (await hub('teammate_feedback', args)).text;
    case 'propose_role_update': return (await hub('propose_role_update', args)).text;
    case 'ask_teammate': return (await hubWait('ask_teammate', args)).text;
    case 'teach_status': return (await hub('teach', {})).text;
    case 'suggest': return (await hub('suggest', args)).text;
    case 'suggest_drop': return (await hub('suggest_drop', args)).text;
    case 'goal_update': return (await hub('goal_update', args)).text;
    case 'show_dashboard': return (await hub('dashboard', args)).text;
    case 'hub_activity': return (await hub('activity', { hours: args.hours || 24 })).text;
    default: throw new Error('unknown tool ' + name);
  }
}

// ---- minimal MCP over stdio (newline-delimited JSON-RPC) ----
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line) handle(line);
  }
});
process.stdin.on('end', () => process.exit(0));

async function handle(line) {
  let m; try { m = JSON.parse(line); } catch { return; }
  const { id, method, params } = m;
  if (id === undefined) return; // notification
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'agent-hub', version: '1.0.0' } } });
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      try {
        const text = await call(params.name, params.arguments || {});
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(text) }] } });
      } catch (e) {
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true } });
      }
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  } catch (e) { send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } }); }
}
