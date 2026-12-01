// Slack bridge (Socket Mode): DM the bot or @mention it to dispatch an agent.
// The reply goes to the message's thread; replying in that thread continues the same agent.
// No public URL needed — the app opens an outbound WebSocket to Slack.

export const SLACK_MANIFEST = {
  display_information: { name: 'Agent Hub', description: 'Dispatch your Claude agents from Slack', background_color: '#000000' },
  features: {
    app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    bot_user: { display_name: 'Agent Hub', always_online: true },
  },
  oauth_config: { scopes: { bot: ['app_mentions:read', 'chat:write', 'im:history', 'im:read', 'im:write', 'reactions:write', 'users:read', 'users:read.email'] } },
  settings: {
    event_subscriptions: { bot_events: ['app_mention', 'message.im'] },
    interactivity: { is_enabled: false },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
};

const FATAL = new Set(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'missing_scope', 'not_allowed_token_type', 'invalid_token']);

export function createSlackBridge(ctx) {
  // ctx: { conf(), updateConf(patch), me(), agents, personas(), createAgent, runTurn, routeTask, stopAgent, finalText, broadcast }
  let ws = null, timer = null, retry = 0, stopping = false, botUserId = null, gen = 0;
  let state = { status: 'off' };
  const seen = new Set();

  const setState = s => { state = s; ctx.broadcast({ type: 'slack', slack: state }); };

  async function api(method, params = {}, token) {
    const tok = token || ctx.conf().botToken;
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    const r = await fetch('https://slack.com/api/' + method, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/x-www-form-urlencoded' }, body });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'slack_error');
    return j;
  }

  function stop() {
    stopping = true; gen++;
    clearTimeout(timer);
    try { ws?.close(); } catch {}
    ws = null;
  }

  async function start() {
    stop();
    const c = ctx.conf();
    if (!c.enabled || !c.botToken || !c.appToken) { setState({ status: 'off' }); return; }
    stopping = false;
    const my = ++gen;
    setState({ status: 'connecting' });
    try {
      const auth = await api('auth.test');
      botUserId = auth.user_id;
      if (!c.ownerId && ctx.me().email) {
        try {
          const u = await api('users.lookupByEmail', { email: ctx.me().email });
          ctx.updateConf({ ownerId: u.user.id, ownerName: u.user.real_name || u.user.name, allowedUsers: [...new Set([u.user.id, ...(c.allowedUsers || [])])] });
        } catch {}
      }
      const conn = await api('apps.connections.open', {}, c.appToken);
      if (my !== gen) return;
      ws = new WebSocket(conn.url);
      ws.onopen = () => { retry = 0; setState({ status: 'connected', team: auth.team, bot: auth.user, botId: botUserId }); };
      ws.onmessage = ev => onFrame(ev.data);
      ws.onclose = () => { if (my === gen && !stopping) { setState({ ...state, status: 'connecting' }); reconnect(); } };
      ws.onerror = () => {};
    } catch (e) {
      if (my !== gen) return;
      setState({ status: 'error', error: e.message });
      if (!FATAL.has(e.message)) reconnect();
    }
  }
  function reconnect() { clearTimeout(timer); timer = setTimeout(start, Math.min(60000, 2000 * 2 ** retry++)); }

  function onFrame(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.envelope_id) try { ws.send(JSON.stringify({ envelope_id: m.envelope_id })); } catch {}
    if (m.type === 'disconnect') { try { ws.close(); } catch {} return; }
    if (m.type === 'events_api') handleEvent(m.payload?.event).catch(e => console.error('slack event', e));
  }

  const unescape = t => String(t || '')
    .replace(/<mailto:[^|>]+\|([^>]+)>/g, '$1')
    .replace(/<(https?:[^|>]+)\|[^>]+>/g, '$1')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

  async function post(channel, thread_ts, text) {
    const chunks = [];
    let t = String(text || '').trim() || '(אין תוכן)';
    while (t.length > 11000) { let cut = t.lastIndexOf('\n', 11000); if (cut < 6000) cut = 11000; chunks.push(t.slice(0, cut)); t = t.slice(cut); }
    chunks.push(t);
    for (const c of chunks) {
      try { await api('chat.postMessage', { channel, thread_ts, markdown_text: c, unfurl_links: false }); }
      catch { await api('chat.postMessage', { channel, thread_ts, text: c.slice(0, 39000), unfurl_links: false }); }
    }
  }
  const react = (channel, timestamp, name) => api('reactions.add', { channel, timestamp, name }).catch(() => {});
  const unreact = (channel, timestamp, name) => api('reactions.remove', { channel, timestamp, name }).catch(() => {});

  function helpText() {
    const ps = ctx.personas();
    const list = ps.length ? ps.map(p => `• ${p.emoji || '🤖'} *${p.name}*${p.handle ? ` — \`${p.handle}:\`` : ''}`).join('\n') : '_עוד לא הוגדרו סוכנים — אפשר להגדיר באפליקציה._';
    return `*Agent Hub* — כתוב לי משימה ואעביר אותה לסוכן המתאים.\n\n*הסוכנים:*\n${list}\n\n*טיפים:*\n• כדי לבחור סוכן ספציפי, התחל בשם שלו: \`dev: תקן את הבאג בטופס\`\n• כדי להמשיך משימה — ענה בשרשור שלה\n• \`עצור\` בשרשור עוצר את הסוכן · \`סטטוס\` מציג מה רץ עכשיו`;
  }

  async function handleEvent(ev) {
    if (!ev) return;
    if (ev.bot_id || ev.subtype || !ev.user || ev.user === botUserId) return;
    const isIM = ev.type === 'message' && ev.channel_type === 'im';
    const isMention = ev.type === 'app_mention';
    if (!isIM && !isMention) return;
    const key = ev.channel + ':' + ev.ts;
    if (seen.has(key)) return;
    seen.add(key); if (seen.size > 2000) seen.delete(seen.values().next().value);

    const c = ctx.conf();
    const allowed = c.allowedUsers?.length ? c.allowedUsers : c.ownerId ? [c.ownerId] : [];
    const threadTs = ev.thread_ts || ev.ts;
    if (!allowed.includes(ev.user)) { await post(ev.channel, threadTs, 'אין לך הרשאה להפעיל סוכנים דרך Agent Hub.'); return; }

    const text = unescape(ev.text).replace(new RegExp(`<@${botUserId}>`, 'g'), '').trim();

    const existing = ev.thread_ts && [...ctx.agents.values()].find(a => a.slack?.channel === ev.channel && a.slack?.thread_ts === ev.thread_ts);
    if (existing) {
      if (/^(עצור|stop)$/i.test(text)) { ctx.stopAgent(existing); await react(ev.channel, ev.ts, 'octagonal_sign'); return; }
      // answering an approval / question right in the thread
      const pend = ctx.pendingFor?.(existing.id);
      if (pend && text) {
        if (pend.kind === 'question') ctx.resolvePending(pend.id, { answer: text });
        else if (/^(כן|אשר|מאשר|אישור|yes|y|ok|approve|go)\b/i.test(text)) ctx.resolvePending(pend.id, { decision: 'allow' });
        else if (/^(לא|בטל|דחה|no|n|deny|cancel)\b/i.test(text)) ctx.resolvePending(pend.id, { decision: 'deny', message: 'The user denied this action in Slack.' });
        else { await post(ev.channel, threadTs, 'ממתין לאישור — ענה `כן` או `לא` (או אשר באפליקציה).'); return; }
        await react(ev.channel, ev.ts, 'ok_hand');
        return;
      }
      if (existing.status === 'running') { await post(ev.channel, threadTs, 'הסוכן עוד עובד על זה — אכתוב כאן כשיסיים. (`עצור` כדי לעצור)'); return; }
      if (!text) return;
      existing.slack.lastTs = ev.ts;
      await react(ev.channel, ev.ts, 'eyes');
      ctx.runTurn(existing, text);
      return;
    }
    if (!text || /^(help|עזרה|סוכנים|agents|\?)$/i.test(text)) { await post(ev.channel, threadTs, helpText()); return; }
    if (/^(status|סטטוס)$/i.test(text)) {
      const running = [...ctx.agents.values()].filter(a => a.status === 'running');
      await post(ev.channel, threadTs, running.length ? '*עובדים עכשיו:*\n' + running.map(a => { const p = ctx.personas().find(x => x.id === a.personaId); return `• ${p ? p.emoji + ' ' + p.name + ' — ' : ''}${a.title}`; }).join('\n') : 'אין סוכנים שעובדים כרגע.');
      return;
    }

    await react(ev.channel, ev.ts, 'eyes');
    const r = await ctx.routeTask(text);
    const p = r?.persona || null;
    const prompt = r?.text || text;
    const a = ctx.createAgent({ prompt, personaId: p?.id || null, source: 'slack' });
    a.slack = { channel: ev.channel, thread_ts: threadTs, lastTs: ev.ts, user: ev.user };
    await post(ev.channel, threadTs, `${p ? `${p.emoji || '🤖'} *${p.name}*` : '🤖 *סוכן כללי*'} התחיל לעבוד על זה — אכתוב כאן כשיסיים.`);
    ctx.runTurn(a, prompt);
  }

  // called by the server when any agent finishes a turn
  async function onTurnDone(a, msg) {
    if (!a.slack || state.status !== 'connected') return;
    const { channel, thread_ts, lastTs } = a.slack;
    try {
      const body = ctx.finalText(msg);
      const head = a.status === 'idle' ? '' : a.status === 'stopped' ? '⏹ הסוכן נעצר.\n\n' : '⚠️ הסוכן נתקל בשגיאה.\n\n';
      await post(channel, thread_ts, head + (body || msg.error || ''));
      await unreact(channel, lastTs, 'eyes');
      await react(channel, lastTs, a.status === 'idle' ? 'white_check_mark' : 'x');
    } catch (e) { console.error('slack reply', e.message); }
  }

  // an agent started from Slack needs the user's approval or answer
  async function onPending(a, item) {
    if (!a.slack || state.status !== 'connected') return;
    const short = v => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 600 ? s.slice(0, 600) + '…' : s; };
    const text = item.kind === 'question'
      ? `❓ *שאלה:* ${item.question}${item.options?.length ? '\n' + item.options.map(o => `• ${o}`).join('\n') : ''}\n\n_ענה כאן בשרשור._`
      : `⏸ *ממתין לאישור שלך:* \`${item.tool_name.split('__').pop()}\`\n${Object.entries(item.input || {}).slice(0, 6).map(([k, v]) => `• *${k}:* ${short(v)}`).join('\n')}\n\n_ענה \`כן\` לאישור או \`לא\` לדחייה (אפשר גם באפליקציה)._`;
    try { await post(a.slack.channel, a.slack.thread_ts, text); } catch {}
  }

  return { start, stop, onTurnDone, onPending, status: () => state };
}
