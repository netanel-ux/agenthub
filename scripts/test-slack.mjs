// Simulated Slack: fake fetch + fake WebSocket, real bridge logic.
import { createSlackBridge } from '../slack.js';
const calls = [];
globalThis.fetch = async (url, opts) => {
  const method = url.split('/api/')[1]; const p = Object.fromEntries(new URLSearchParams(opts.body));
  calls.push({ method, ...p });
  const r = { 'auth.test': { user_id: 'UBOT', user: 'agent-hub', team: 'Acme' }, 'users.lookupByEmail': { user: { id: 'UOWNER', real_name: 'Owner' } }, 'apps.connections.open': { url: 'wss://fake' } }[method] || {};
  return { json: async () => ({ ok: true, ...r }) };
};
let sock;
globalThis.WebSocket = class { constructor() { sock = this; this.sent = []; setTimeout(() => this.onopen?.(), 5); } send(m) { this.sent.push(m); } close() {} };
let conf = { enabled: true, botToken: 'xoxb-1', appToken: 'xapp-1' };
const agents = new Map(); const runs = [];
const personas = [{ id: 'p1', name: 'מתכנת', handle: 'dev', emoji: '👨‍💻', role: 'code' }, { id: 'p2', name: 'מנהל קמפיינים', handle: 'ads', emoji: '📣', role: 'ads' }];
const bridge = createSlackBridge({
  conf: () => conf, updateConf: p => { conf = { ...conf, ...p }; }, me: () => ({ email: 'me@x.com' }), agents, personas: () => personas,
  createAgent: o => { const a = { id: 'a' + agents.size, status: 'idle', personaId: o.personaId, title: o.prompt, messages: [] }; agents.set(a.id, a); return a; },
  runTurn: (a, t) => { a.status = 'running'; runs.push([a.id, a.personaId, t]); },
  routeTask: async t => t.startsWith('dev:') ? { persona: personas[0], text: t.slice(4).trim() } : { persona: personas[1], text: t },
  stopAgent: a => { a.status = 'stopped'; }, finalText: m => m.text, broadcast: () => {},
});
const frame = (ev, n) => sock.onmessage({ data: JSON.stringify({ type: 'events_api', envelope_id: 'e' + n, payload: { event: ev } }) });
const wait = ms => new Promise(r => setTimeout(r, ms));
await bridge.start(); await wait(20);
const check = (name, ok) => console.log(ok ? '✓' : '✗', name);
check('connected + owner resolved', bridge.status().status === 'connected' && conf.ownerId === 'UOWNER' && conf.allowedUsers.includes('UOWNER'));
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'USTRANGER', ts: '1.0', text: 'hi' }, 1); await wait(20);
check('stranger rejected', calls.some(c => c.method === 'chat.postMessage' && c.markdown_text?.includes('אין לך הרשאה')) && runs.length === 0);
check('envelope acked', sock.sent.some(s => s.includes('e1')));
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '2.0', text: 'dev: תקן את &lt;form&gt;' }, 2); await wait(20);
check('routed to dev with prefix stripped + unescaped', runs[0]?.[1] === 'p1' && runs[0]?.[2] === 'תקן את <form>');
check('ack in thread + 👀', calls.some(c => c.method === 'chat.postMessage' && c.thread_ts === '2.0' && c.markdown_text.includes('מתכנת')) && calls.some(c => c.method === 'reactions.add' && c.name === 'eyes'));
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '2.0', text: 'dev: dup' }, 3); await wait(20);
check('duplicate event ignored', runs.length === 1);
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '3.0', thread_ts: '2.0', text: 'עוד משהו' }, 4); await wait(20);
check('busy agent answers "still working"', calls.some(c => c.markdown_text?.includes('עוד עובד')) && runs.length === 1);
const a = agents.get('a0'); a.status = 'idle';
await bridge.onTurnDone(a, { text: '## סיימתי\nתיקנתי.' });
check('result posted to thread + ✅', calls.some(c => c.method === 'chat.postMessage' && c.thread_ts === '2.0' && c.markdown_text.includes('סיימתי')) && calls.some(c => c.method === 'reactions.add' && c.name === 'white_check_mark'));
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '4.0', thread_ts: '2.0', text: 'עכשיו תוסיף טסט' }, 5); await wait(20);
check('thread reply continues same agent', runs[1]?.[0] === 'a0' && runs[1]?.[2] === 'עכשיו תוסיף טסט');
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '5.0', thread_ts: '2.0', text: 'עצור' }, 6); await wait(20);
check('"עצור" stops it', a.status === 'stopped');
frame({ type: 'app_mention', channel: 'C1', user: 'UOWNER', ts: '6.0', text: '<@UBOT> תעלה קמפיין חדש' }, 7); await wait(20);
check('channel mention routed (auto) without bot tag', runs[2]?.[1] === 'p2' && runs[2]?.[2] === 'תעלה קמפיין חדש');
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UBOT', bot_id: 'B1', ts: '7.0', text: 'loop?' }, 8); await wait(20);
check('own bot messages ignored', runs.length === 3);
frame({ type: 'message', channel_type: 'im', channel: 'D1', user: 'UOWNER', ts: '8.0', text: 'עזרה' }, 9); await wait(20);
check('help lists agents', calls.some(c => c.markdown_text?.includes('dev:') && c.markdown_text.includes('מנהל קמפיינים')));
bridge.stop(); process.exit(0);
