// Dry-run the delivery step with DRAFT tools (nothing is actually sent).
process.env.PORT = '3199';
process.env.DATA_DIR = process.argv[2];
const { _test, ready } = await import('../server.js');
await ready;
const email = process.argv[3];
const a = _test.createAgent({ prompt: 'test', title: 'בדיקת שליחה מ-Agent Hub', model: 'claude-haiku-5-5' });
a.messages.push({ role: 'user', text: 'test' }, { role: 'assistant', blocks: [{ type: 'text', text: '## בדיקת שליחה\n\nזו **טיוטת בדיקה** של Agent Hub.\n\n- פריט 1\n- פריט 2' }] });
_test.deliverResult(a, 1, { email, slack: 'me' }, { email: 'mcp__claude_ai_Gmail__create_draft', slack: 'mcp__claude_ai_Slack__slack_send_message_draft' });
const t0 = Date.now();
const iv = setInterval(() => {
  const d = a.messages[1].delivery;
  if (d.status !== 'sending' || Date.now() - t0 > 170000) { console.log(JSON.stringify(d)); clearInterval(iv); process.exit(0); }
}, 1000);
