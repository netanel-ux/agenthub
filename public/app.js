const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = { get(k, d) { try { const v = localStorage.getItem('ah:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('ah:' + k, JSON.stringify(v)); } catch {} } };
if (/Electron/.test(navigator.userAgent)) document.body.classList.add('electron');

const S = { models: [], perms: [], efforts: [], agents: [], schedules: [], personas: [], current: null, view: 'home', personaView: null, caps: null, usage: null, me: {}, settings: {}, home: '',
  draft: { model: store.get('model', 'claude-opus-5-5'), effort: store.get('effort', ''), perm: store.get('perm', 'auto'), cwd: store.get('cwd', ''), persona: store.get('persona', 'auto'), chrome: store.get('chrome', false), deliver: { email: '', slack: '' } },
  pdraft: null, // per-task overrides on a persona page
  turnDeliver: { email: '', slack: '' } };
const draft = () => (S.view === 'persona' && S.pdraft) || S.draft;
const personaOf = id => S.personas.find(p => p.id === id) || null;
const pname = p => `${p.emoji || '🤖'} ${p.name}`;
S.pending = []; S.vault = []; S.channels = []; S.channelView = null;
Object.assign(S, { expanded: new Set(), paneOpened: new Set(), olderHTML: {}, olderIds: {}, optsOpen: false, paneSeen: new Set(), paneClosed: new Set(), paneTab: {}, paneFile: {}, paneAuto: {}, paneDoc: null, paneFull: false, inlineArt: new Set() });

/* ---------------- presence: what each agent is doing right now ---------------- */
const PRESENCE_LABEL = { idle: 'במנוחה', working: 'עובד', thinking: 'חושב', waiting: 'ממתין לך', blocked: 'תקוע', paused: 'בהשתלטות שלך', done: 'סיים' };
function actText(a) {
  if (!a) return '';
  if (a.paused) return 'מושהה — אתה בשליטה';
  const pend = S.pending.find(p => p.agentId === a.id);
  if (pend) return pend.kind === 'question' ? 'שואל: ' + pend.question : pend.kind === 'role' ? '✏️ מחכה שתאשר שינוי תפקיד' : pend.kind === 'proposal' ? '🧭 מציע בוט חדש — מחכה לך' : pend.kind === 'routine' ? '⏰ מציע שגרה — מחכה לך' : 'ממתין לאישור: ' + actionLabel(pend.tool_name);
  const x = a.act;
  if (!x) return a.status === 'running' ? 'מתחיל…' : '';
  if (x.kind === 'queued') return x.why === 'soon' ? 'מתחיל עוד רגע…' : x.why === 'mem' ? `ממתין (${x.pos}) — הזיכרון של המחשב לחוץ, יתחיל כשיתפנה` : x.why === 'cpu' ? `ממתין (${x.pos}) — המעבד עמוס, יתחיל עוד רגע` : `ממתין לתור (${x.pos}) — ${S.settings.parallelAuto ? 'המחשב בתפוסה מלאה' : `עד ${S.settings.maxParallel || 3} במקביל (הגדרות)`}`;
  if (x.kind === 'thinking') return 'חושב…';
  if (x.kind === 'writing') return 'כותב תשובה…';
  if (x.kind === 'consult') return `🤔 מתייעץ עם ${(x.names || []).join(', ')}…`;
  if (x.kind === 'tool') { const arg = toolArg(x.name, x.input); return toolName(x.name) + (arg ? ' — ' + arg : ''); }
  return '';
}
function stateOfTask(a) {
  if (a.paused) return 'paused';
  if (a.waiting || S.pending.some(p => p.agentId === a.id)) return 'waiting';
  if (a.status === 'running') return a.act?.kind === 'thinking' || !a.act ? 'thinking' : 'working';
  const recent = Date.now() - a.updatedAt < 3 * 3600e3;
  if (a.status === 'error' && recent) return 'blocked';
  if (a.status === 'idle' && Date.now() - a.updatedAt < 120000) return 'done'; // brief green check, then back to idle
  return 'idle';
}
const STATE_RANK = { waiting: 6, paused: 5, working: 4, thinking: 3, blocked: 2, done: 1, idle: 0 };
function presence(personaId) {
  const tasks = S.agents.filter(a => a.personaId === personaId && !['reflect', 'scan'].includes(a.source)); // internal runs aren't "what it did last"
  let best = { state: 'idle', task: null };
  for (const t of tasks) { const s = stateOfTask(t); if (STATE_RANK[s] > STATE_RANK[best.state]) best = { state: s, task: t }; }
  if (best.state === 'idle' && tasks[0]) best.task = tasks[0];
  return best;
}
const hueOf = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
// A small face per agent. viewBox 0..100; features change with the presence state.
const INK = '#1d1b24';
const FACE = {
  brows: {
    idle: ['M27 32 Q36 28 45 32', 'M55 32 Q64 28 73 32'],
    working: ['M27 30 L45 35', 'M55 35 L73 30'],
    thinking: ['M27 27 Q36 21 45 28', 'M55 33 Q64 31 73 33'],
    waiting: ['M27 27 Q36 22 45 27', 'M55 27 Q64 22 73 27'],
    blocked: ['M27 35 L45 29', 'M55 29 L73 35'],
    paused: ['M28 34 Q36 32 44 34', 'M56 34 Q64 32 72 34'],
    done: ['M27 30 Q36 25 45 30', 'M55 30 Q64 25 73 30'],
  },
  mouth: {
    idle: `<path d="M39 70 Q50 77 61 70" stroke="${INK}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`,
    working: `<ellipse class="talk" cx="50" cy="71.5" rx="6.5" ry="4" fill="${INK}"/>`,
    thinking: `<path d="M41 72 Q46 68 51 72 T61 69" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    waiting: `<ellipse cx="50" cy="72" rx="4.2" ry="5" fill="${INK}"/>`,
    blocked: `<path d="M38 75 Q50 66 62 75" stroke="${INK}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`,
    paused: `<path d="M44 72 L56 72" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`,
    done: `<path d="M34 66 Q50 86 66 66 Z" fill="${INK}"/><path d="M42 75 Q50 79 58 75 Q50 83 42 75Z" fill="#e86a7a"/>`,
  },
};
// Alternate features, shown by expression classes on .bav (x-wink, x-tongue, x-wow, x-laugh, x-love, x-dizzy, x-shy…)
const heart = cx => `<path d="M${cx} 52 C${cx - 11} 44 ${cx - 8} 35 ${cx} 40 C${cx + 8} 35 ${cx + 11} 44 ${cx} 52Z" fill="#ff4d6d"/>`;
const spiral = cx => `<path d="M${cx} 45 m-7 0 a7 7 0 1 0 14 0 a5.2 5.2 0 1 0 -10.4 0 a3.4 3.4 0 1 0 6.8 0 a1.6 1.6 0 1 0 -3.2 0" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
const FACE_ALT_EYES = `<g class="e-alt e-happy"><path d="M28 47 Q36 37 44 47 M56 47 Q64 37 72 47" stroke="${INK}" stroke-width="3.8" fill="none" stroke-linecap="round"/></g>`
  + `<g class="e-alt e-heart">${heart(36)}${heart(64)}</g>`
  + `<g class="e-alt e-dizzy"><g class="spin-l">${spiral(36)}</g><g class="spin-r">${spiral(64)}</g></g>`
  + `<g class="e-alt e-winkarc"><path d="M56 46 Q64 51 72 46" stroke="${INK}" stroke-width="3.6" fill="none" stroke-linecap="round"/></g>`
  + `<g class="e-alt blush"><ellipse cx="24" cy="60" rx="7" ry="4.5" fill="#ff6f8a" opacity=".55"/><ellipse cx="76" cy="60" rx="7" ry="4.5" fill="#ff6f8a" opacity=".55"/></g>`;
const FACE_ALT_MOUTHS = `<g class="m-alt m-tongue"><path d="M37 67 Q50 79 63 67" stroke="${INK}" stroke-width="3.2" fill="none" stroke-linecap="round"/><path class="tongue" d="M42.5 70.5 Q42 90 50.5 90 Q59 90 58.5 70.5 Z" fill="#ff7a90" stroke="${INK}" stroke-width="2"/><path d="M50.5 74 L50.5 83" stroke="#d9546a" stroke-width="1.4" stroke-linecap="round"/></g>`
  + `<g class="m-alt m-wow"><ellipse cx="50" cy="73" rx="5.8" ry="7.2" fill="${INK}"/></g>`
  + `<g class="m-alt m-laugh"><path d="M32 64 Q50 92 68 64 Z" fill="${INK}"/><path d="M40 77 Q50 85 60 77 Q50 90 40 77Z" fill="#ff7a90"/></g>`
  + `<g class="m-alt m-kiss"><path d="M47 67 Q54 70 49.5 72.5 Q55 75 47.5 78" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/></g>`;
function eyesSVG(state) {
  if (state === 'done') return `<path d="M28 47 Q36 38 44 47 M56 47 Q64 38 72 47" stroke="${INK}" stroke-width="3.6" fill="none" stroke-linecap="round"/>`;
  if (state === 'paused') return `<path d="M29 45 Q36 50 43 45 M57 45 Q64 50 71 45" stroke="${INK}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  const r = state === 'waiting' ? 11 : state === 'blocked' ? 8.5 : 9.5, pr = state === 'blocked' ? 3.2 : state === 'waiting' ? 5 : 4.6;
  const eye = (cx, side) => `<g class="eye-${side}"><ellipse cx="${cx}" cy="45" rx="${r - 0.8}" ry="${r}" fill="#fff"/><g class="pup"><circle cx="${cx}" cy="45.5" r="${pr}" fill="${INK}"/><circle cx="${cx + 1.6}" cy="43.6" r="${pr * 0.32}" fill="#fff"/></g></g>`;
  return `<g class="lid"><g class="look">${eye(36, 'l')}${eye(64, 'r')}</g></g>`;
}
// ---- look & feel (v1.32): face style, colors, theme — chosen on the "עיצוב" page, applied everywhere ----
const UI_DEF = { face: 'classic', theme: 'night', accent: null, buttons: 'mono', bubble: 'gray', wall: 'none', font: 'heebo', size: 'm', faceColors: 'auto', motion: 'on', simple: 'on' };
function uiConf() { let cached = {}; if (!S.settings?.ui) try { cached = JSON.parse(localStorage.getItem('ui') || '{}'); } catch {} return { ...UI_DEF, ...cached, ...(S.settings?.ui || {}), ...(S.uiPreview || {}) }; }
const hslHex = (h, sat, l) => { sat /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = sat * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join(''); };
const hexHue = hex => { const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return Math.round(h * 60 + 360) % 360; };
const FONTS = { heebo: ['Heebo', 'Heebo:wght@300;400;500;600;700'], rubik: ['Rubik', 'Rubik:wght@400;500;600;700'], assistant: ['Assistant', 'Assistant:wght@400;500;600;700'], varela: ['Varela Round', 'Varela+Round'] };
function applyUI() {
  const u = uiConf(), r = document.documentElement;
  for (const k of ['theme', 'buttons', 'bubble', 'wall', 'motion', 'simple']) r.dataset[k] = u[k];
  placeSideMenu(u.simple !== 'off');
  const acc = u.accent || '#8B5CF6', n = parseInt(acc.slice(1), 16);
  r.style.setProperty('--acc', acc); r.style.setProperty('--acc-rgb', `${n >> 16 & 255},${n >> 8 & 255},${n & 255}`);
  const [fam, q] = FONTS[u.font] || FONTS.heebo;
  if (u.font !== 'heebo' && !document.getElementById('font-' + u.font)) { const l = document.createElement('link'); l.id = 'font-' + u.font; l.rel = 'stylesheet'; l.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`; document.head.appendChild(l); }
  r.style.setProperty('--font', `"Inter","${fam}",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif`);
  let easy = false; try { easy = localStorage.getItem('easy') === '1'; } catch {}
  r.style.setProperty('--zoom', String(({ s: .92, m: 1, l: 1.1, xl: 1.22 }[u.size] || 1) * (easy ? 1.16 : 1)));
  if (!S.uiPreview) try { localStorage.setItem('ui', JSON.stringify(S.settings?.ui || u)); } catch {}
}
function faceFill(p, h) {
  if (p?.color) return p.color;
  const m = uiConf().faceColors;
  return m === 'pastel' ? `hsl(${h} 62% 80%)` : m === 'vivid' ? `hsl(${h} 80% 58%)` : m === 'mono' ? (uiConf().accent || '#8B5CF6') : `hsl(${h} 52% 64%)`;
}
function animeEyes(state, h) {
  if (state === 'done' || state === 'paused') return eyesSVG(state);
  const ry = state === 'waiting' ? 13 : state === 'blocked' ? 10.5 : 12, pr = state === 'blocked' ? .75 : 1;
  const eye = (cx, side) => `<g class="eye-${side}"><ellipse cx="${cx}" cy="50" rx="9.5" ry="${ry}" fill="#fff"/><g class="pup"><ellipse cx="${cx}" cy="51" rx="${7 * pr}" ry="${9.5 * pr}" fill="hsl(${h} 60% 42%)"/><ellipse cx="${cx}" cy="52" rx="${3.6 * pr}" ry="${5.2 * pr}" fill="${INK}"/><ellipse cx="${cx - 2.6}" cy="46.5" rx="2.8" ry="3.4" fill="#fff"/><circle cx="${cx + 2.8}" cy="55" r="1.5" fill="#fff" opacity=".9"/></g><path d="M${cx - 11} ${50 - ry + 3} Q${cx} ${50 - ry - 4} ${cx + 11} ${50 - ry + 2}" stroke="${INK}" stroke-width="3.4" fill="none" stroke-linecap="round"/></g>`;
  return `<g class="lid"><g class="look">${eye(34, 'l')}${eye(66, 'r')}</g></g>`;
}
function toonEyes(state) {
  if (state === 'done' || state === 'paused') return eyesSVG(state);
  const ry = state === 'waiting' ? 14 : state === 'blocked' ? 10 : 12.5, pr = state === 'waiting' ? 3.4 : 2.8;
  const eye = (cx, side) => `<g class="eye-${side}"><ellipse cx="${cx}" cy="45" rx="10.5" ry="${ry}" fill="#fff" stroke="${INK}" stroke-width="2.6"/><g class="pup"><circle cx="${cx + (side === 'l' ? 2 : -2)}" cy="46" r="${pr}" fill="${INK}"/></g>${state === 'blocked' ? `<path d="M${cx - 11} 39 L${cx + 11} 39" stroke="${INK}" stroke-width="2.6"/>` : ''}</g>`;
  return `<g class="lid"><g class="look">${eye(39.5, 'l')}${eye(60.5, 'r')}</g></g>`;
}
function robotEyes(state, glow) {
  if (state === 'done' || state === 'paused') return eyesSVG(state);
  const pr = state === 'waiting' ? 5.6 : state === 'blocked' ? 3 : 4.6, hh = state === 'blocked' ? 8 : 14;
  const eye = (cx, side) => `<g class="eye-${side}"><rect x="${cx - 9}" y="${45 - hh / 2}" width="18" height="${hh}" rx="4" fill="${glow}" opacity=".16"/><g class="pup"><circle cx="${cx}" cy="45" r="${pr}" fill="${glow}"/></g></g>`;
  return `<g class="lid"><g class="look">${eye(35, 'l')}${eye(65, 'r')}</g></g>`;
}
const around = (sc, inner) => `<g transform="translate(50 72) scale(${sc}) translate(-50 -72)">${inner}</g>`;
function avatarHTML(p, state, size, tip) {
  const fs = uiConf().face;
  const h = p?.color ? hexHue(p.color) : hueOf(p?.id || 'general'), fill = faceFill(p, h);
  const [b1, b2] = FACE.brows[state] || FACE.brows.idle;
  const extras = state === 'thinking' ? '<g class="dots"><circle cx="80" cy="16" r="3.2" fill="#fff"/><circle cx="88" cy="9" r="4" fill="#fff"/><circle cx="97" cy="2" r="4.8" fill="#fff"/></g>'
    : state === 'working' ? `<path class="sweat" d="M80 24 Q84 31 80 34 Q76 31 80 24Z" fill="#8fd3ff"/>`
    : state === 'paused' ? '<text class="zz" x="74" y="20" font-size="16" font-weight="700" fill="#e3d2ff">z</text>'
    : state === 'done' && fs !== 'robot' ? '<circle cx="25" cy="60" r="5.5" fill="#ff7a90" opacity=".45"/><circle cx="75" cy="60" r="5.5" fill="#ff7a90" opacity=".45"/>' : '';
  const brows = sw => `<path class="brow" d="${b1}" stroke="${INK}" stroke-width="${sw}" fill="none" stroke-linecap="round"/><path class="brow" d="${b2}" stroke="${INK}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`;
  const mouth = `<g class="m-base">${FACE.mouth[state] || FACE.mouth.idle}</g>${FACE_ALT_MOUTHS}`;
  let body;
  if (fs === 'anime') body = `<rect x="4" y="4" width="92" height="92" rx="34" style="fill:${fill}"/>
    <path d="M5 47 C2 14 22 4 50 4 C78 4 98 14 95 47 L89 31 L82 38 L74 23 L64 35 L54 20 L45 34 L35 22 L25 36 L16 28 Z" fill="hsl(${h} 42% 30%)"/>
    ${brows(2.6)}<g class="e-base">${animeEyes(state, h)}</g>${FACE_ALT_EYES}
    <path d="M50.5 62 L49 64.5" stroke="${INK}" stroke-opacity=".45" stroke-width="2" stroke-linecap="round"/>
    <ellipse cx="22" cy="65" rx="7" ry="3.6" fill="#ff7a90" opacity=".38"/><ellipse cx="78" cy="65" rx="7" ry="3.6" fill="#ff7a90" opacity=".38"/>
    ${around(.72, mouth)}`;
  else if (fs === 'toon') body = `<rect x="6" y="6" width="88" height="88" rx="44" style="fill:${fill}" stroke="${INK}" stroke-width="3.6"/>
    ${brows(4.2)}<g class="e-base">${toonEyes(state)}</g>${FACE_ALT_EYES}
    <ellipse cx="50" cy="61" rx="6.5" ry="4.8" style="fill:${fill}" stroke="${INK}" stroke-width="2.6"/><ellipse cx="48" cy="59.5" rx="2" ry="1.3" fill="#fff" opacity=".6"/>
    ${around(1.12, mouth)}`;
  else if (fs === 'robot') {
    const glow = `hsl(${h} 95% 68%)`;
    body = `<path d="M50 5 L50 14" stroke="#9aa3b2" stroke-width="3"/><circle class="ant" cx="50" cy="6" r="4.2" fill="${glow}"/>
    <rect x="1.5" y="45" width="8" height="18" rx="3" fill="#8b94a3"/><rect x="90.5" y="45" width="8" height="18" rx="3" fill="#8b94a3"/>
    <rect x="7" y="13" width="86" height="83" rx="20" style="fill:${fill}"/><rect x="7" y="13" width="86" height="83" rx="20" fill="#fff" opacity=".12"/>
    <rect x="14.5" y="21" width="71" height="67" rx="15" fill="#13151c"/>
    ${brows(3).replaceAll(INK, glow)}<g class="e-base">${robotEyes(state, glow).replaceAll(INK, glow)}</g>${FACE_ALT_EYES.replaceAll(INK, glow)}
    ${mouth.replaceAll(INK, glow)}`;
  } else body = `<rect x="4" y="4" width="92" height="92" rx="32" style="fill:${fill}"/>
    <ellipse cx="38" cy="22" rx="26" ry="11" fill="#fff" opacity=".18"/>
    ${brows(3.4)}<g class="e-base">${eyesSVG(state)}</g>${FACE_ALT_EYES}
    <path d="M50 51 Q53.5 58 51 60.5 Q48.5 61.5 46.5 59.8" stroke="${INK}" stroke-opacity=".55" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    ${mouth}`;
  const svg = `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="face-g">${body}${extras}</g></svg>`;
  const ind = state === 'waiting' ? '<span class="ind amber"></span>' : state === 'blocked' ? '<span class="ind red"></span>' : state === 'done' ? '<span class="ind green">✓</span>' : state === 'working' ? '<span class="ind purple"></span>' : '';
  return `<span class="bav ${state} fs-${fs}" style="--s:${size}px" ${tip ? `data-tip="${esc(tip)}"` : ''}>${svg}${p ? `<span class="badge">${esc(p.emoji || '🤖')}</span>` : ''}${ind}</span>`;
}
// Pupils follow the mouse anywhere on the screen.
const mouse = { x: innerWidth / 2, y: innerHeight / 3 };
let lookRaf = 0;
function lookAll() {
  lookRaf = 0;
  document.querySelectorAll('.bav .look').forEach(g => {
    const r = g.ownerSVGElement?.getBoundingClientRect(); if (!r || !r.width) return;
    const cx = r.left + r.width / 2, cy = r.top + r.height * 0.45, dx = mouse.x - cx, dy = mouse.y - cy, d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / (r.width * 1.5)), max = 4.2;
    g.style.transform = `translate(${(dx / d) * max * k}px,${(dy / d) * max * k * 0.8}px)`;
  });
}
const scheduleLook = () => { if (!lookRaf) lookRaf = requestAnimationFrame(lookAll); };
document.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; scheduleLook(); }, { passive: true });
new MutationObserver(scheduleLook).observe(document.body, { childList: true, subtree: true });
function personaAvatar(p, size) {
  const pr = presence(p.id);
  const tip = `${p.name} · ${PRESENCE_LABEL[pr.state]}${pr.task && ['working', 'thinking', 'waiting', 'paused'].includes(pr.state) ? '\n' + actText(pr.task) : ''}`;
  return avatarHTML(p, pr.state, size, tip);
}

/* ---------------- faces come alive: expressions, reactions, easter eggs ---------------- */
const EXPR = ['x-smile', 'x-wink', 'x-tongue', 'x-wow', 'x-laugh', 'x-love', 'x-shy', 'x-dizzy', 'x-listen', 'x-nod', 'x-kiss'];
function faceDo(el, cls, ms = 1400) {
  if (!el || !el.classList) return;
  el.classList.remove(...EXPR.filter(c => c !== 'x-smile')); void el.getBoundingClientRect();
  el.classList.add(cls);
  clearTimeout(el._xt); el._xt = setTimeout(() => el.classList.remove(cls), ms);
}
const chatFaces = () => [...document.querySelectorAll('#thread .bot-av .bav, .hd-who .bav')];
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
// hover: a smile; stay a while: shy
document.addEventListener('mouseover', e => { const b = e.target.closest?.('.bav'); if (!b || b._hov) return; b._hov = true; b.classList.add('x-smile'); b._shy = setTimeout(() => faceDo(b, 'x-shy', 1800), 2600); });
document.addEventListener('mouseout', e => { const b = e.target.closest?.('.bav'); if (!b || b.contains(e.relatedTarget)) return; b._hov = false; b.classList.remove('x-smile'); clearTimeout(b._shy); });
// click a face: a random reaction; poke it 5 times fast and it gets dizzy
let pokes = [];
document.addEventListener('click', e => {
  const b = e.target.closest?.('.bav'); if (!b) return;
  const now = Date.now(); pokes = pokes.filter(t => now - t < 1800); pokes.push(now);
  if (pokes.length >= 5) { pokes = []; faceDo(b, 'x-dizzy', 2600); toast(pick(['😵‍💫 די! אני רואה כוכבים', '😵‍💫 עוד נגיעה אחת ואני מתפטר', '😵‍💫 אוקיי אוקיי, הבנתי, אתה פה'])); return; }
  faceDo(b, pick(['x-wink', 'x-tongue', 'x-wow', 'x-laugh', 'x-kiss']));
}, true);
// typing: the bots in this chat lean in and listen; sending: a nod
document.addEventListener('input', e => { if (e.target.id !== 'input') return; chatFaces().forEach(b => { b.classList.add('x-listen'); clearTimeout(b._lt); b._lt = setTimeout(() => b.classList.remove('x-listen'), 1400); }); });
document.addEventListener('submit', e => {
  if (e.target.id !== 'composer') return;
  const said = $('#input')?.value || '';
  setTimeout(() => chatFaces().forEach((b, k) => setTimeout(() => faceDo(b, /תודה|תודה רבה|thanks|thank you|אלוף|כל הכבוד|מעולה|אחלה|גאון|❤|🙏/i.test(said) ? 'x-love' : 'x-nod', 1600), k * 90)), 60);
}, true);
// idle life: now and then a face on screen winks, smiles or sticks its tongue out
setInterval(() => {
  if (document.hidden || document.body.classList.contains('party')) return;
  const faces = [...document.querySelectorAll('.bav.idle, .bav.done')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 18 && r.bottom > 0 && r.top < innerHeight && !b._hov; });
  if (!faces.length || Math.random() > 0.35) return;
  const r = Math.random();
  faceDo(pick(faces), r < 0.4 ? 'x-smile' : r < 0.62 ? 'x-wink' : r < 0.8 ? 'x-tongue' : r < 0.92 ? 'x-wow' : 'x-laugh', 1100);
}, 4200);
// late at night the idle bots get sleepy
const nightCheck = () => { const h = new Date().getHours(); document.body.classList.toggle('night', h >= 23 || h < 5); };
nightCheck(); setInterval(nightCheck, 600000);
// ↑↑↓↓←→←→BA → the whole team throws a party
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let kseq = [];
function party(ms = 6000) {
  document.body.classList.add('party'); toast(pick(['🎉 הצוות חוגג איתך!', '🪩 מסיבה! (אבל רק לשש שניות, יש עבודה)', '🎉 קוד סודי זוהה. הבוטים משתוללים']));
  clearTimeout(party._t); party._t = setTimeout(() => document.body.classList.remove('party'), ms);
}
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, [contenteditable]')) return;
  kseq = [...kseq, e.key.length === 1 ? e.key.toLowerCase() : e.key].slice(-KONAMI.length);
  if (kseq.join() === KONAMI.join()) { kseq = []; party(); }
});
// click the ✳ logo 7 times: everyone sticks their tongue out at you
let logoClicks = [];
document.addEventListener('click', e => {
  if (!e.target.closest?.('.side .brand, .brand-logo, .logo')) return;
  const now = Date.now(); logoClicks = logoClicks.filter(t => now - t < 2500); logoClicks.push(now);
  if (logoClicks.length >= 7) { logoClicks = []; document.querySelectorAll('.bav').forEach((b, k) => setTimeout(() => faceDo(b, 'x-tongue', 2200), k * 40)); toast('😛'); }
});

/* ---------------- approvals & questions (inline cards) ---------------- */
const ACTION_LABELS = {
  send_message: 'שליחת מייל', create_draft: 'יצירת טיוטת מייל', reply: 'תשובה למייל', forward: 'העברת מייל', slack_send_message: 'הודעה בסלאק', slack_schedule_message: 'תזמון הודעה בסלאק',
  create_event: 'יצירת אירוע ביומן', update_event: 'עדכון אירוע ביומן', delete_event: 'מחיקת אירוע ביומן', respond_to_event: 'מענה להזמנה',
  ads_activate_entity: 'הפעלה/עצירה בפייסבוק אדס', ads_update_entity: 'שינוי בפייסבוק אדס', ads_create_campaign: 'יצירת קמפיין', ads_create_ad_set: 'יצירת ad set', ads_create_ad: 'יצירת מודעה', ads_boost_ig_post: 'קידום פוסט', ads_duplicate_entity: 'שכפול בפייסבוק אדס',
  Bash: 'הרצת פקודה בטרמינל', Write: 'כתיבת קובץ', Edit: 'עריכת קובץ', MultiEdit: 'עריכת קובץ', NotebookEdit: 'עריכת מחברת',
  share_file: 'שיתוף קובץ', propose_agent: 'הצעת בוט חדש', propose_routine: 'הצעת שגרה', apply_proposals: 'החלת שינויים באינטרקום', apollo_emailer_messages_send_now: 'שליחת מייל ב‑Apollo',
};
const actionLabel = n => ACTION_LABELS[String(n).split('__').pop()] || toolName(n);
function pendingCardHTML(it) {
  const a = S.agents.find(x => x.id === it.agentId) || (S.current?.id === it.agentId ? S.current : null);
  const p = personaOf(it.personaId);
  const who = p ? p.name : 'בוט כללי';
  const head = `<div class="ph">${p ? avatarHTML(p, 'waiting', 30) : avatarHTML(null, 'waiting', 30)}<div class="t"><b>${it.kind === 'question' ? `${esc(who)} שואל אותך` : `${esc(who)} מבקש אישור: ${esc(actionLabel(it.tool_name))}`}</b><span dir="auto">${esc(a?.title || it.title || '')} · ${fmtWhen(it.createdAt)}</span></div>${a?.channelId ? `<button class="mini" data-gochan="${a.channelId}">לקבוצה</button>` : a ? `<button class="mini" data-open="${a.id}">לשיחה</button>` : ''}</div>`;
  if (it.kind === 'routine') {
    const x = it.input || {}, f = x.freq || {};
    return `<div class="pcard q" data-pend="${it.id}"><div class="ph">${p ? avatarHTML(p, 'waiting', 30) : avatarHTML(null, 'waiting', 30)}<div class="t"><b>${esc(who)} מציע שגרה קבועה</b><span>${fmtWhen(it.createdAt)}</span></div></div>
      ${it.question ? `<div class="q-text" dir="auto" style="font-size:14px;color:#cfd8ef">💡 ${esc(it.question)}</div>` : ''}
      <div class="kv"><label>שם</label><input class="inp" data-f="name" dir="auto" value="${esc(x.name || '')}"><label>מתי</label><span>${esc(freqText(f))}${f.type === 'daily' ? ` · <input class="inp" data-f="time" type="time" value="${esc(f.time || '08:00')}" style="width:110px;display:inline-block;direction:ltr">` : ''}</span></div>
      <textarea class="inp" data-f="prompt" dir="auto" style="min-height:90px">${esc(x.prompt || '')}</textarea>
      <div class="acts"><button class="approve" data-allow>צור שגרה</button><button class="ghost" data-deny>לא עכשיו</button><input class="inp" data-reason placeholder="הערה (לא חובה)" dir="auto" style="flex:1;min-width:160px"></div></div>`;
  }
  if (it.kind === 'role') {
    const x = it.input || {}, t = personaOf(x.personaId), self = x.personaId === it.personaId;
    return `<div class="pcard q" data-pend="${it.id}"><div class="ph">${p ? avatarHTML(p, 'waiting', 30) : ''}<div class="t"><b>${esc(who)} מציע ${self ? 'לחדד את התפקיד שלו' : `לחדד את התפקיד של ${esc(t?.name || 'בוט')}`}</b><span>${fmtWhen(it.createdAt)}</span></div></div>
      ${it.question ? `<div class="q-text md" dir="auto">💡 ${md(it.question)}</div>` : ''}
      <div class="st-label" style="margin:6px 0 4px">התפקיד החדש (אפשר לערוך לפני שמאשרים):</div>
      <textarea class="inp" data-f="role" dir="auto" style="min-height:170px">${esc(x.role || '')}</textarea>
      <details style="margin-top:6px"><summary class="st-label" style="cursor:pointer">התפקיד הנוכחי</summary><div class="role-old" dir="auto">${esc(x.old || '')}</div></details>
      <div class="acts"><button class="approve" data-allow>עדכן את התפקיד</button><button class="ghost" data-deny>לא עכשיו</button><input class="inp" data-reason placeholder="למה לא / מה לשנות (לא חובה)" dir="auto" style="flex:1;min-width:160px"></div></div>`;
  }
  if (it.kind === 'proposal') {
    const x = it.input || {};
    return `<div class="pcard q" data-pend="${it.id}"><div class="ph">${p ? avatarHTML(p, 'waiting', 30) : avatarHTML(null, 'waiting', 30)}<div class="t"><b>${esc(who)} מציע בוט חדש לצוות</b><span>${fmtWhen(it.createdAt)}</span></div></div>
      ${it.question ? `<div class="q-text" dir="auto" style="font-size:14px;color:#cfd8ef">💡 ${esc(it.question)}</div>` : ''}
      <div class="kv" style="grid-template-columns:70px 60px 1fr 120px"><label>בוט</label><input class="inp" data-f="emoji" value="${esc(x.emoji || '🤖')}" style="text-align:center"><input class="inp" data-f="name" dir="auto" value="${esc(x.name || '')}"><input class="inp ltr" data-f="handle" placeholder="handle" value="${esc(x.handle || '')}"></div>
      <textarea class="inp" data-f="role" dir="auto" style="min-height:150px">${esc(x.role || '')}</textarea>
      <div class="acts" style="margin-top:8px"><select class="inp" data-f="model" style="width:auto">${S.models.map(m => `<option value="${m.id}" ${m.id === x.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>
        <label class="st-label" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-f="chrome" ${x.chrome ? 'checked' : ''}> גישה לכרום</label></div>
      <div class="acts"><button class="approve" data-allow>צור את הבוט</button><button class="ghost" data-deny>לא עכשיו</button><input class="inp" data-reason placeholder="למה לא / מה לשנות (לא חובה)" dir="auto" style="flex:1;min-width:160px"></div></div>`;
  }
  if (it.kind === 'question') {
    return `<div class="pcard q" data-pend="${it.id}">${head}<div class="q-text md" dir="auto">${md(it.question)}</div>
      ${it.options?.length ? `<div class="opts">${it.options.map(o => `<button class="ghost" data-answer="${esc(o)}" style="padding:6px 14px;font-size:13.5px">${esc(o)}</button>`).join('')}</div>` : ''}
      <div class="acts" style="align-items:flex-end"><textarea class="inp" data-free rows="2" placeholder="תשובה חופשית — אפשר להדביק גם טקסט ארוך (⌘+Enter לשליחה)" dir="auto" style="flex:1;min-height:44px;resize:vertical"></textarea><button class="approve" data-send-answer>שלח</button></div><div class="q-note">🧠 הבוט לא מנחש — הוא שואל. מה שתענה נשמר, וכל הצוות לא ישאל את זה שוב.</div></div>`;
  }
  const inp = it.input || {}, short = String(it.tool_name).split('__').pop();
  let fields = '';
  const row = (k, label, val, ltr) => `<label>${label}</label><input class="inp ${ltr ? 'ltr' : ''}" data-f="${k}" readonly value="${esc(Array.isArray(val) ? val.join(', ') : val ?? '')}" dir="auto">`;
  if (['send_message', 'reply', 'forward', 'create_draft'].includes(short)) {
    fields = `<div class="kv">${inp.to ? row('to', 'אל', inp.to, true) : ''}${inp.cc ? row('cc', 'עותק', inp.cc, true) : ''}${inp.subject !== undefined ? row('subject', 'נושא', inp.subject) : ''}</div>`
      + (inp.body !== undefined || !inp.htmlBody ? `<textarea class="inp" data-f="body" readonly dir="auto">${esc(inp.body || '')}</textarea>` : '')
      + (inp.htmlBody ? `<div class="sec-h" style="margin:8px 0 4px">תצוגת המייל</div><div class="html-prev">${window.DOMPurify ? DOMPurify.sanitize(inp.htmlBody) : esc(inp.htmlBody)}</div>` : '');
  } else if (short === 'slack_send_message' || short === 'slack_schedule_message') {
    fields = `<div class="kv">${row('channel_id', 'ערוץ', inp.channel_id, true)}</div><textarea class="inp" data-f="message" readonly dir="auto">${esc(inp.message || '')}</textarea>`;
  } else if (short === 'Bash') {
    fields = `<div class="sec-h" style="margin:2px 0 6px">${esc(inp.description || 'פקודה')}</div><textarea class="inp ltr cmd" data-f="command" readonly>${esc(inp.command || '')}</textarea>`;
  } else if (/^(Write|Edit|MultiEdit)$/.test(short)) {
    fields = `<div class="st-label" style="direction:ltr;text-align:right;margin-bottom:6px">${esc(inp.file_path || '')}</div>` + (short === 'Write'
      ? `<textarea class="inp ltr cmd" data-f="content" readonly style="min-height:160px">${esc(String(inp.content || '').slice(0, 20000))}</textarea>`
      : `<div class="code-view">${(inp.edits || [inp]).map(e => `<span class="del">${esc(String(e.old_string || '').slice(0, 3000))}</span><span class="add">${esc(String(e.new_string || '').slice(0, 3000))}</span>`).join('\n')}</div>`);
  } else if (['create_event', 'update_event'].includes(short)) {
    fields = `<div class="kv">${inp.summary !== undefined ? row('summary', 'כותרת', inp.summary) : ''}${inp.start ? `<label>מתי</label><span>${esc(typeof inp.start === 'object' ? (inp.start.dateTime || inp.start.date) : inp.start)}</span>` : ''}${inp.attendees ? `<label>משתתפים</label><span style="direction:ltr;text-align:right">${esc(JSON.stringify(inp.attendees).slice(0, 200))}</span>` : ''}</div>`;
  }
  return `<div class="pcard" data-pend="${it.id}">${head}${it.rule ? `<div class="rule-tag" dir="auto">📏 לפי הכלל שלך: ${esc(it.rule)}</div>` : ''}${fields}
    <details${fields ? '' : ' open'} class="pd"><summary class="st-label" style="cursor:pointer">כל הפרטים (${esc(short)})</summary><textarea class="inp ltr" data-json readonly style="min-height:110px;margin-top:6px">${esc(JSON.stringify(inp, null, 2))}</textarea></details>
    <div class="acts"><button class="approve" data-allow>${short === 'send_message' || short === 'slack_send_message' ? 'אשר ושלח' : short === 'Bash' ? 'אשר והרץ' : 'אשר'}</button><button class="ghost" data-editcard>ערוך</button><button class="ghost danger" data-deny>דחה</button><input class="inp" data-reason placeholder="סיבה / הנחיה לבוט (לא חובה)" dir="auto" style="flex:1;min-width:160px"></div></div>`;
}
async function submitPending(card, kind) {
  const id = card.dataset.pend, it = S.pending.find(x => x.id === id);
  if (!it) return;
  let body;
  if (kind === 'answer') body = { answer: card._answer };
  else if (kind === 'deny') body = { decision: 'deny', message: card.querySelector('[data-reason]')?.value.trim() || undefined };
  else {
    let input = { ...(it.input || {}) };
    if (it.kind === 'routine') {
      const v = k => card.querySelector(`[data-f="${k}"]`)?.value.trim();
      const upd = { name: v('name'), prompt: v('prompt'), freq: { ...(it.input.freq || {}), ...(v('time') ? { time: v('time') } : {}) } };
      card.style.opacity = .5;
      try { await api('/api/pending/' + id, { method: 'POST', body: { decision: 'allow', updatedInput: upd } }); toast(`⏰ השגרה "${upd.name}" נוצרה`); } catch (e) { toast(e.message); card.style.opacity = 1; }
      return;
    }
    if (it.kind === 'role') {
      card.style.opacity = .5;
      try { await api('/api/pending/' + id, { method: 'POST', body: { decision: 'allow', updatedInput: { role: card.querySelector('[data-f="role"]').value.trim() } } }); toast('✓ התפקיד עודכן — מהמשימה הבאה'); } catch (e) { toast(e.message); card.style.opacity = 1; }
      return;
    }
    if (it.kind === 'proposal') {
      card.querySelectorAll('[data-f]').forEach(el => { input[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
      card.style.opacity = .5;
      try { await api('/api/pending/' + id, { method: 'POST', body: { decision: 'allow', updatedInput: input } }); toast(`${input.emoji || ''} ${input.name} הצטרף לצוות`); } catch (e) { toast(e.message); card.style.opacity = 1; }
      return;
    }
    const js = card.querySelector('[data-json]');
    try { if (js && js.value.trim() !== JSON.stringify(it.input, null, 2).trim()) input = JSON.parse(js.value); } catch { return toast('ה‑JSON לא תקין'); }
    card.querySelectorAll('[data-f]').forEach(el => {
      const k = el.dataset.f, v = el.value;
      input[k] = Array.isArray(it.input?.[k]) ? v.split(/[,;]\s*/).map(s => s.trim()).filter(Boolean) : v;
    });
    body = { decision: 'allow', updatedInput: input };
  }
  card.style.opacity = .5;
  try { await api('/api/pending/' + id, { method: 'POST', body }); toast(kind === 'deny' ? 'נדחה' : kind === 'answer' ? 'התשובה נשלחה' : 'אושר ✓'); }
  catch (e) { toast(e.message); card.style.opacity = 1; }
}
document.addEventListener('click', e => {
  const card = e.target.closest('.pcard'); if (!card) return;
  if (e.target.closest('[data-editcard]')) { card.classList.add('editing'); card.querySelectorAll('[readonly]').forEach(x => x.removeAttribute('readonly')); card.querySelector('details.pd')?.setAttribute('open', ''); (card.querySelector('[data-f]') || card.querySelector('[data-json]'))?.focus(); e.target.closest('[data-editcard]').remove(); return; }
  if (e.target.closest('[data-allow]')) submitPending(card, 'allow');
  else if (e.target.closest('[data-deny]')) submitPending(card, 'deny');
  else if (e.target.closest('[data-answer]')) { card._answer = e.target.closest('[data-answer]').dataset.answer; submitPending(card, 'answer'); }
  else if (e.target.closest('[data-send-answer]')) { const v = card.querySelector('[data-free]').value.trim(); if (!v) return toast('כתוב תשובה'); card._answer = v; submitPending(card, 'answer'); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches?.('.pcard [data-free]')) { e.preventDefault(); e.target.closest('.pcard').querySelector('[data-send-answer]').click(); }
});

const ICON = {
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  cpu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9z"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  clock: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  play: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>',
  check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 2v6M12 16v6M2 12h6M16 12h6M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4"/></svg>',
  menu: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  stop: '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  copy: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>',
  slack: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 3v8M15 13v8M3 15h8M13 9h8"/></svg>',
};
const EFFORT_LABEL = { '': 'ברירת מחדל', low: 'נמוך', medium: 'בינוני', high: 'גבוה', xhigh: 'גבוה מאוד', max: 'מקסימום' };
const STATUS_LABEL = { running: 'עובד…', idle: 'הושלם', error: 'שגיאה', stopped: 'נעצר' };
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-agent-app': '1', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600); }
const modelLabel = id => S.models.find(m => m.id === id)?.label || id;
const permLabel = id => S.perms.find(p => p.id === id)?.label || id;
const hasDeliver = d => !!(d && (d.email || d.slack));
function deliverLabel(d) {
  if (!hasDeliver(d)) return 'שליחת תוצאה';
  const p = []; if (d.email) p.push(d.email === S.me.email ? 'מייל אליי' : 'מייל'); if (d.slack) p.push(/^(me|לי|אני)$/i.test(d.slack) ? 'סלאק אליי' : 'סלאק ' + d.slack);
  return p.join(' + ');
}
function fmtWhen(ts) {
  if (!ts) return '—';
  const d = new Date(ts), now = new Date(), t = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  const day = new Date(d).setHours(0, 0, 0, 0), today = new Date(now).setHours(0, 0, 0, 0), diff = Math.round((day - today) / 864e5);
  if (diff === 0) return 'היום ' + t; if (diff === 1) return 'מחר ' + t; if (diff === -1) return 'אתמול ' + t;
  if (diff > 1 && diff < 7) return 'יום ' + DAYS[d.getDay()] + ' ' + t;
  return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }) + ' ' + t;
}
const EVENT_SRC = { email: { icon: '📨', label: 'מייל חדש', ph: 'from:client@acme.com  /  subject:חשבונית  /  is:important', hint: 'שאילתת חיפוש של Gmail. ריק = כל מייל חדש בתיבה.' }, slack: { icon: '💬', label: 'הודעה בסלאק', ph: '#ads-alerts  /  "דחוף" in:#marketing', hint: 'שם ערוץ (כל הודעה חדשה בו) או שאילתת חיפוש של סלאק. הודעות שלך לא נספרות.' }, folder: { icon: '📁', label: 'קובץ חדש בתיקייה', ph: '~/Downloads/invoices', hint: 'כל קובץ חדש שנכנס לתיקייה (לא בתתי־תיקיות) מפעיל את השגרה, והבוט מקבל את הנתיב שלו.' }, webhook: { icon: '🔗', label: 'Webhook', ph: '', hint: 'כתובת מקומית שכל כלי במחשב (n8n מקומי, Shortcuts, סקריפט) יכול לשלוח אליה POST — התוכן מגיע לבוט.' } };
function freqText(f = {}) {
  if (f.type === 'event') { const e = EVENT_SRC[f.source] || EVENT_SRC.email; return `${e.icon} ${e.label}${f.source === 'folder' && f.folder ? ' · ' + f.folder : f.query ? ' · ' + f.query : ''}`; }
  if (f.type === 'interval') { const m = f.everyMinutes; return m % 60 === 0 ? (m === 60 ? 'כל שעה' : `כל ${m / 60} שעות`) : `כל ${m} דקות`; }
  if (f.type === 'once') return 'פעם אחת · ' + fmtWhen(f.at && new Date(f.at).getTime());
  const d = (f.days?.length ? f.days : [0, 1, 2, 3, 4, 5, 6]).slice().sort();
  const days = d.length === 7 ? 'כל יום' : d.join() === '0,1,2,3,4' ? 'ימים א׳–ה׳' : d.map(i => DAYS[i]).join(' ');
  return `${days} · ${f.time}`;
}

/* ---------------- markdown ---------------- */
// "What you can ask me": example requests for a bot (made once on the server from its role); a tap fills the composer
async function loadExamples(p) {
  const el = $('#pEx'); if (!el) return;
  let ex = S.exCache?.[p.id];
  if (!ex) { el.innerHTML = '<span class="st-label"><i class="spin"></i> מכין רעיונות למה אפשר לבקש…</span>'; try { ex = (await api(`/api/personas/${p.id}/examples`)).examples || []; (S.exCache ||= {})[p.id] = ex; } catch { ex = []; } }
  const cur = $('#pEx'); if (!cur || S.personaView !== p.id) return;
  cur.innerHTML = ex.length ? `<span class="ex-t">💡 מה אפשר לבקש ממני:</span>${ex.map(x => `<button type="button" data-ex="${esc(x)}" dir="auto">${esc(x)}</button>`).join('')}` : '';
  cur.querySelectorAll('[data-ex]').forEach(b => b.addEventListener('click', () => { const ta = $('#input'); if (!ta) return; ta.value = b.dataset.ex; ta.dispatchEvent(new Event('input')); ta.focus(); }));
}
// Last time a bot did something (internal runs don't count) — the sidebar and team are ordered by it
function lastActive(pid) { let t = 0; for (const a of S.agents) if (a.personaId === pid && !['reflect', 'scan'].includes(a.source) && a.updatedAt > t) t = a.updatedAt; return t; }
const byRecent = list => list.slice().sort((x, y) => (lastActive(y.id) - lastActive(x.id)) || ((y.createdAt || 0) - (x.createdAt || 0)));
// Messages between bots, shown inside the chat in their own style: what this bot sent a teammate (a hand-off or a question)
// and what came back — live while the teammate is still working, with a link to their full conversation.
const findPer = x => S.personas.find(p => p.handle === x || p.name === x || p.id === x || (x && p.name.toLowerCase() === String(x).toLowerCase()));
function childFor(a, task) { const key = '↪ ' + String(task || '').replace(/\s+/g, ' ').slice(0, 40); return S.agents.find(x => x.parentId === a.id && String(x.title || '').startsWith(key)) || null; }
function ibMsg(dir, from, to, label, body, extra = '') {
  return `<div class="ib ${dir}"><div class="ib-av">${from ? personaAvatar(from, 26) : '🤖'}</div><div class="ib-b"><div class="ib-h"><b dir="auto">${esc(from?.name || 'בוט')}</b><span class="ib-arr">←</span><span dir="auto">${esc(to)}</span><span class="ib-k">${label}</span></div>${body}${extra}</div></div>`;
}
function interbotHTML(m, a) {
  const me = personaOf(a.personaId);
  return m.blocks.filter(b => b.type === 'tool' && /agent-hub__(delegate|ask_teammate|teammate_feedback|propose_role_update)$/.test(b.name)).map(b => {
    const inp = b.input || {};
    if (/teammate_feedback$/.test(b.name)) {
      const t = findPer(inp.agent), learned = (String(b.result || '').match(/recorded the lesson: "([^"]+)"/) || [])[1];
      return ibMsg('out', me, t?.name || inp.agent || 'עמית', inp.kind === 'praise' ? '👏 מחמאה' : '💬 משוב', `<div class="md">${md(inp.feedback || '')}</div>`, learned ? `<div class="ib-learn">🧠 ${esc(t?.name || 'העמית')} למד: ${esc(learned)}</div>` : '');
    }
    if (/propose_role_update$/.test(b.name)) {
      const t = /^(me|self|אני)$/i.test(String(inp.agent || '')) ? me : findPer(inp.agent);
      return ibMsg('out', me, 'לך', '✏️ הצעה לתפקיד', `<div class="md">${md(`מציע לחדד את התפקיד של ${t?.name || 'בוט'}${inp.why ? ' — ' + inp.why : ''}`)}</div>`, '<div class="ib-learn">הכרטיס מחכה לאישור שלך ב"צריך אותך"</div>');
    }
    const ask = /ask_teammate$/.test(b.name);
    const all = ask && /^(all|everyone|group|team|כולם|הקבוצה|כל הקבוצה)$/i.test(String(inp.agent || '').trim());
    const tp = all ? null : findPer(inp.agent), toName = all ? 'כל הצוות' : (tp?.name || inp.agent || 'עמית');
    let html = ibMsg('out', me, toName, ask ? '🤔 שאלה' : '🤝 משימה', `<div class="md">${md(ask ? inp.question : inp.task)}</div>`);
    const child = ask ? null : childFor(a, inp.task);
    if (b.result == null) {
      const doing = child ? (actText(child) || 'עובד על זה…') : 'חושב על זה…';
      html += ibMsg('in wait', tp, me?.name || '', '', `<span class="live-line"><i class="spin p"></i>${esc(doing)}</span>`, child ? `<button class="lnk ib-open" data-open="${child.id}">צפה בשיחה שלהם ›</button>` : '');
    } else {
      let parts;
      const res = String(b.result || '').replace(/\n*\(Weigh this with what you found yourself[\s\S]*$/, '');
      if (ask) parts = res.split(/\n\n---\n\n/).map(x => { const mm = x.match(/^([^\n:]{1,60})(?: \(could not answer\))?:\n([\s\S]*)$/); return mm ? { p: findPer(mm[1].trim()), name: mm[1].trim(), text: mm[2] } : { p: tp, name: toName, text: x }; });
      else { const mm = res.match(/^([^\n]{1,80}?) (?:finished|ended with status[^:]*):\n\n([\s\S]*)$/); parts = [{ p: tp, name: toName, text: mm ? mm[2] : child && /^Handed to/.test(res) ? (child.preview || 'עובד על זה ברקע…') : res }]; }
      html += parts.map(x => ibMsg('in', x.p || { name: x.name }, me?.name || '', '', `<div class="md">${md(x.text)}</div>`, child ? `<button class="lnk ib-open" data-open="${child.id}">צפה בשיחה שלהם ›</button>` : '')).join('');
    }
    return html;
  }).join('');
}
// A clean one-line description of a bot (no "אתה", no bracketed English that scrambles right-to-left text)
function roleLine(p, max = 70) { const t = String(p.role || '').split('\n').find(l => l.trim())?.replace(/^אתה\s+/, '').replace(/\s*\([^)]*\)?/g, '').replace(/[.:]\s*$/, '').trim() || ''; return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t; }
function md(text) {
  let html;
  if (window.marked && window.DOMPurify) html = DOMPurify.sanitize(marked.parse(text || '', { gfm: true, breaks: true }));
  else html = esc(text).replace(/\n/g, '<br>');
  const d = document.createElement('div'); d.innerHTML = html;
  // direction per block: any Hebrew in it → right-to-left (so "4. CTA / (מסך…)" doesn't flip); pure English stays left-to-right
  const HE = /[\u0590-\u05FF]/;
  d.querySelectorAll('p,li,h1,h2,h3,h4,blockquote,td,th').forEach(e => e.setAttribute('dir', HE.test(e.textContent) ? 'rtl' : 'auto'));
  d.querySelectorAll('pre').forEach(e => { if (HE.test(e.textContent)) e.setAttribute('dir', 'rtl'); });
  d.querySelectorAll(':not(pre) > code').forEach(e => { if (HE.test(e.textContent)) e.classList.add('he'); });
  d.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  return d.innerHTML;
}

/* ---------------- tools ---------------- */
const CHROME_ACTIONS = { navigate: 'ניווט', computer: 'פעולה בדף', browser_batch: 'רצף פעולות', tabs_create_mcp: 'טאב חדש', tabs_close_mcp: 'סגירת טאב', tabs_context_mcp: 'טאבים', read_page: 'קריאת דף', get_page_text: 'קריאת טקסט', find: 'חיפוש בדף', form_input: 'מילוי טופס', javascript_tool: 'הרצת JS', file_upload: 'העלאת קובץ', resize_window: 'שינוי גודל', list_connected_browsers: 'דפדפנים מחוברים', select_browser: 'בחירת דפדפן', switch_browser: 'החלפת דפדפן', read_console_messages: 'קונסול', read_network_requests: 'בקשות רשת', gif_creator: 'הקלטת GIF', upload_image: 'העלאת תמונה' };
const HUB_TOOLS = { show_dashboard: '📊 דשבורד',  delegate: '🤝 העברה לעמית', ask_human: '❓ שאלה אליך', list_agents: '👥 רשימת הצוות', save_skill: '💡 שמירת מיומנות', vault_get: '🔐 כספת', hub_activity: '📋 פעילות הצוות', propose_agent: '🧭 הצעת בוט', propose_routine: '⏰ הצעת שגרה', teach_status: '🎓 צופה בך', group_assign: '🤝 העברה בקבוצה', group_post: '📣 עדכון לקבוצה', ask_teammate: '🤔 התייעצות עם עמית', recall: '🧠 חיפוש בשיחות קודמות', follow_up: '🔁 קביעת מעקב', task_plan: '📋 תוכנית', task_step: '✔️ התקדמות בתוכנית', teammate_feedback: '💬 משוב לעמית', propose_role_update: '✏️ הצעה לשיפור תפקיד' };
function toolName(n) {
  if (n.startsWith('mcp__agent-hub__')) return HUB_TOOLS[n.split('__').pop()] || n.split('__').pop();
  if (n.startsWith('mcp__claude-in-chrome__')) { const act = n.split('__').pop(); return '🌐 Chrome · ' + (CHROME_ACTIONS[act] || act); }
  if (n.startsWith('mcp__')) { const [, server, ...rest] = n.split('__'); return server.replace(/^claude_ai_/, '').replace(/_/g, ' ') + ' · ' + rest.join('__'); }
  return n;
}
function toolArg(name, input) {
  if (!input || typeof input !== 'object') return '';
  if (name === 'mcp__agent-hub__delegate') { const p = S.personas.find(x => x.handle === input.agent || x.name === input.agent || x.id === input.agent); return `${p ? p.emoji + ' ' + p.name : input.agent}: ${String(input.task || '').slice(0, 120)}`; }
  if (name === 'mcp__agent-hub__ask_human') return input.question || '';
  if (name === 'mcp__agent-hub__save_skill') return '/' + (input.name || '');
  if (name === 'mcp__agent-hub__vault_get') return input.name || '';
  if (name === 'mcp__agent-hub__group_assign') { const p = S.personas.find(x => x.handle === input.agent || x.name === input.agent || x.id === input.agent); return `${p ? p.name : input.agent}: ${String(input.task || '').slice(0, 100)}`; }
  if (name === 'mcp__agent-hub__group_post') return String(input.text || '').slice(0, 120);
  if (name === 'mcp__agent-hub__recall') return String(input.query || '');
  if (name === 'mcp__agent-hub__follow_up') return `בעוד ${input.days || '?'} ימים: ${String(input.check || '').slice(0, 100)}`;
  if (name === 'mcp__agent-hub__ask_teammate') { const p = S.personas.find(x => x.handle === input.agent || x.name === input.agent || x.id === input.agent); return `${p ? p.name : /^(all|כולם)$/i.test(input.agent || '') ? 'כל הקבוצה' : input.agent}: ${String(input.question || '').slice(0, 110)}`; }
  if (name === 'mcp__agent-hub__propose_agent') return `${input.emoji || ''} ${input.name || ''}`;
  if (name.endsWith('__browser_batch') && Array.isArray(input.actions)) return input.actions.map(x => (x.name || '') + (x.input?.action ? ':' + x.input.action : '') + (x.input?.url ? ' ' + x.input.url : '')).join(' → ').slice(0, 160);
  if (name.endsWith('__computer') && input.action) return input.action + (input.coordinate ? ' @' + input.coordinate.join(',') : '') + (input.text ? ' "' + String(input.text).slice(0, 40) + '"' : '');
  const pick = input.command || input.file_path || input.path || input.pattern || input.query || input.url || input.skill || input.description || input.prompt;
  if (pick) return String(pick).split('\n')[0].slice(0, 160);
  const first = Object.values(input).find(v => typeof v === 'string');
  return first ? first.slice(0, 160) : '';
}
function toolHTML(b, running) {
  const st = b.result != null ? (b.isError ? `<span class="st err">${ICON.x}</span>` : `<span class="st ok">${ICON.check}</span>`) : (running ? '<span class="st"><i class="spin"></i></span>' : '<span class="st" style="color:var(--dim)">•</span>');
  const sub = b.sub ? `<span class="chip">${b.sub} פעולות · ${esc(toolName(b.subLast || ''))}</span>` : '';
  const res = b.result != null ? `<div class="lbl">תוצאה</div><pre class="${b.isError ? 'err' : ''}">${esc(b.result)}</pre>` : '';
  const shot = b.image ? `<img class="shot shot-link" loading="lazy" src="${esc(b.image)}" alt="צילום מסך">` : '';
  const cam = (b.image ? '<span title="יש צילום מסך" style="opacity:.7">📷</span>' : '') + (b.approval ? `<span class="dec ${b.approval}">${b.approval === 'allow' ? '✓ אושר' : '✗ נדחה'}${b.edited ? ' · נערך' : ''}</span>` : '');
  return `<details class="tool"><summary>${st}<span class="tn">${esc(toolName(b.name))}</span><span class="ta">${esc(toolArg(b.name, b.input))}</span>${cam}${sub}</summary>${shot}<div class="lbl">קלט</div><pre>${esc(JSON.stringify(b.input, null, 2))}</pre>${res}</details>`;
}

/* ---------------- sidebar ---------------- */
// The rail is built around entities (team, channels) — not a date-sorted chat history.
const computerActive = a => a.status === 'running' && a.chrome && /claude-in-chrome/.test(a.act?.name || '');
const isSimple = () => uiConf().simple !== 'off';
// simple view: the page links, usage and "needs you" live in one menu behind ☰, the sidebar is just the chat list
function placeSideMenu(on) {
  const menu = $('#sideMenu'), side = $('.side'); if (!menu || !side) return;
  const parts = ['#quick', '.nav-pinned', '.side-foot'].map(x => document.querySelector(x)).filter(Boolean);
  const nb = $('#newBtn'); if (nb) nb.title = on ? 'בוט חדש' : 'משימה חדשה (⌘N)';
  if (on) parts.forEach(n => { if (n.parentElement !== menu) menu.appendChild(n); });
  else { const list = $('#list'); for (const n of parts) if (n.parentElement === menu) { if (n.id === 'quick') side.insertBefore(n, list); else side.appendChild(n); } }
}
function toggleSideMenu(e, force) { e?.stopPropagation?.(); const side = $('.side'); if (!side) return; side.classList.toggle('menu-open', force ?? !side.classList.contains('menu-open')); }
document.addEventListener('click', e => { const side = $('.side'); if (!side?.classList.contains('menu-open')) return; if (e.target.closest('#sideMenu [data-nav], #sideMenu button') || !e.target.closest('#sideMenu, #menuBtn')) side.classList.remove('menu-open'); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('.side')?.classList.remove('menu-open'); });
const plainPrev = (t = '') => String(t).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(^|\s)(#{1,6}|>)\s+/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/\s+/g, ' ').trim();
const SEEN_KEY = 'seenChats';
function seenMap() { try { const raw = localStorage.getItem(SEEN_KEY); if (!raw) { const m = { _init: Date.now() }; localStorage.setItem(SEEN_KEY, JSON.stringify(m)); return m; } return JSON.parse(raw); } catch { return {}; } }
function markSeen(key) { try { const m = seenMap(); m[key] = Date.now(); localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch {} }
function fmtListTime(t) { if (!t) return ''; const d = new Date(t), now = new Date(), days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return days === 0 ? fmtClock(t) : days === 1 ? 'אתמול' : days < 7 ? ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'][d.getDay()] : d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }); }
function chatListHTML() {
  const seen = seenMap(), rows = [];
  for (const p of S.personas) {
    const tasks = S.agents.filter(a => a.personaId === p.id && !a.channelId && !['watch', 'measure'].includes(a.source));
    const last = chatConvs(p.id)[0], t = Math.max(0, ...tasks.map(a => a.updatedAt || 0));
    const run = tasks.find(a => a.status === 'running'), waits = S.pending.filter(x => tasks.some(a => a.id === x.agentId)).length;
    const line = waits ? `<span class="cl-l warn">✋ מחכה לתשובה שלך</span>` : run ? `<span class="cl-l live">${esc(actText(run) || 'עובד…')}</span>` : `<span class="cl-l" dir="auto">${esc(plainPrev(last?.preview) || roleLine(p))}</span>`;
    const unread = !waits && !run && last && last.status !== 'running' && (last.updatedAt || 0) > (seen['p:' + p.id] || seen._init || 0) && last.turns > 0 && !(S.view === 'agent' && S.current?.personaId === p.id);
    const active = S.view === 'persona' && S.personaView === p.id || (S.view === 'agent' && S.current?.personaId === p.id && !S.current?.channelId);
    rows.push({ t, html: `<div class="item bot cl ${active ? 'active' : ''}" data-pid="${p.id}" role="button" tabindex="0">${personaAvatar(p, 44)}<span class="cl-b"><span class="cl-top"><span class="nm" dir="auto">${esc(p.name)}</span><span class="cl-t ${unread || waits ? 'hot' : ''}">${esc(fmtListTime(t))}</span></span><span class="cl-bot">${line}${waits ? `<span class="cl-n warn">${waits}</span>` : unread ? '<span class="cl-n"></span>' : ''}</span></span></div>` });
  }
  for (const c of S.channels) {
    const ag = S.agents.filter(a => a.channelId === c.id), t = Math.max(c.updatedAt || 0, ...ag.map(a => a.updatedAt || 0));
    const run = ag.some(a => a.status === 'running'), waits = S.pending.filter(x => ag.some(a => a.id === x.agentId)).length;
    const active = (S.view === 'channel' && S.channelView === c.id) || (S.view === 'agent' && S.current?.channelId === c.id);
    rows.push({ t, html: `<div class="item cl ${active ? 'active' : ''}" data-ch="${c.id}" role="button" tabindex="0"><span class="cl-av">${esc(c.emoji || '#')}</span><span class="cl-b"><span class="cl-top"><span class="nm" dir="auto">${esc(c.name)}</span><span class="cl-t">${esc(fmtListTime(t))}</span></span><span class="cl-bot">${waits ? '<span class="cl-l warn">✋ מחכה לך</span>' : run ? '<span class="cl-l live">הצוות עובד…</span>' : `<span class="cl-l" dir="auto">קבוצה · ${(c.members || []).length} בוטים</span>`}${waits ? `<span class="cl-n warn">${waits}</span>` : ''}</span></span></div>` });
  }
  rows.sort((x, y) => y.t - x.t);
  const gen = S.agents.filter(a => !a.personaId && !a.channelId);
  const pend = S.pending.length;
  const openTasks = (S.stasks?.tasks || []).filter(t => t.status !== 'done' && t.status !== 'stale' && t.kind !== 'watch' && t.kind !== 'waiting').length;
  const homeRow = `<button class="item cl home-row ${S.view === 'home' ? 'active' : ''}" data-nav="home"><span class="cl-av home"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/></svg></span><span class="cl-b"><span class="cl-top"><span class="nm">בית</span></span><span class="cl-bot"><span class="cl-l">${openTasks ? `היום שלך · ${openTasks} משימות פתוחות` : 'היום שלך במבט אחד'}</span></span></span></button>`;
  return `${homeRow}${pend ? `<button class="item cl pin" data-nav="pending"><span class="cl-av warn">✋</span><span class="cl-b"><span class="cl-top"><span class="nm">צריך אותך</span></span><span class="cl-bot"><span class="cl-l">${pend === 1 ? 'בוט אחד מחכה לתשובה' : pend + ' בוטים מחכים לתשובה'}</span><span class="cl-n warn">${pend}</span></span></span></button>` : ''}
    ${rows.map(r => r.html).join('') || `<button class="item" data-addp style="color:var(--muted)"><span class="em">+</span><span class="t">הגדר בוט ראשון</span></button>`}
    ${gen.length ? `<div class="item cl ${S.view === 'general' ? 'active' : ''}" data-general role="button" tabindex="0"><span class="cl-av">🤖</span><span class="cl-b"><span class="cl-top"><span class="nm">משימות בלי בוט</span></span><span class="cl-bot"><span class="cl-l">${gen.length} שיחות</span></span></span></div>` : ''}
    <button class="cl-add" data-addp>+ בוט חדש</button>`;
}
function renderList() {
  const el = $('#list');
  const pc = S.pending.length;
  document.title = pc ? `(${pc}) Agent Hub` : 'Agent Hub';
  const on = S.schedules.filter(s => s.enabled).length;
  const setCnt = (id, n, warn) => { const c = $(id); if (!c) return; c.textContent = n || ''; c.style.display = n ? '' : 'none'; c.classList.toggle('warn', !!warn); };
  setCnt('#schedCnt', on); setCnt('#pendCnt', pc, true); { const md = $('#menuDot'); if (md) md.style.display = pc || (S.suggestions || []).some(x => x.status === 'new') ? '' : 'none'; } setCnt('#suggCnt', (S.suggestions || []).filter(x => x.status === 'new').length);
  document.querySelectorAll('.side [data-nav]').forEach(b => b.classList.toggle('on', { home: S.view === 'home', board: S.view === 'board', routines: S.view === 'schedules', artifacts: S.view === 'artifacts', activity: S.view === 'activity', memory: S.view === 'memory', settings: S.view === 'settings' || S.view === 'design' }[b.dataset.nav] || false));
  if (isSimple()) { el.innerHTML = chatListHTML(); return; }
  const team = S.personas.length
    ? byRecent(S.personas).map(p => {
        const tasks = S.agents.filter(a => a.personaId === p.id);
        const run = tasks.filter(a => a.status === 'running').length, comp = tasks.some(computerActive);
        const pr = presence(p.id), tip = `${p.name} · ${PRESENCE_LABEL[pr.state]}${pr.task && ['working', 'thinking', 'waiting', 'paused', 'blocked'].includes(pr.state) ? '\n' + actText(pr.task) : ''}`;
        const role = roleLine(p);
        return `<div class="item bot ${S.view === 'persona' && S.personaView === p.id || (S.view === 'agent' && S.current?.personaId === p.id && !S.current?.channelId) ? 'active' : ''}" data-pid="${p.id}" data-tip="${esc(tip)}" role="button" tabindex="0">${personaAvatar(p, 28)}<span class="t"><span class="nm" dir="auto">${esc(p.name)}</span><span class="sub" dir="auto">${['working', 'thinking', 'waiting', 'paused', 'blocked'].includes(pr.state) ? esc(actText(pr.task) || PRESENCE_LABEL[pr.state]) : esc(role)}</span></span>${comp ? '<span class="pdot"></span>' : ''}${run ? `<span class="run">${run}</span>` : ''}</div>`;
      }).join('')
    : `<button class="item" data-addp style="color:var(--muted)"><span class="em">+</span><span class="t">הגדר בוט ראשון</span></button>`;
  const chans = S.channels.map(c => {
    const run = S.agents.filter(a => a.channelId === c.id && a.status === 'running').length;
    const waiting = S.pending.some(x => S.agents.find(a => a.id === x.agentId)?.channelId === c.id);
    return `<div class="item ${(S.view === 'channel' && S.channelView === c.id) || (S.view === 'agent' && S.current?.channelId === c.id) ? 'active' : ''}" data-ch="${c.id}" role="button" tabindex="0"><span class="em" style="color:var(--muted);font-weight:600">#</span><span class="t" dir="auto">${esc(c.emoji ? c.emoji + ' ' : '')}${esc(c.name)}</span>${waiting ? '<span class="run" style="color:var(--amber)">●</span>' : run ? `<span class="run">${run}</span>` : ''}</div>`;
  }).join('') || (S.personas.length > 1 ? `<button class="item" data-addch style="color:var(--muted)"><span class="em">+</span><span class="t">קבוצה סביב יעד</span></button>` : '');
  const gen = S.agents.filter(a => !a.personaId && !a.channelId);
  const genRun = gen.filter(a => a.status === 'running').length;
  el.innerHTML = `<div class="group gh">הבוטים שלי<button class="add" data-addp title="בוט חדש">+</button></div>${team}
    ${S.personas.length ? `<div class="group gh">צ'אטים קבוצתיים<button class="add" data-addch title="צ'אט קבוצתי חדש">+</button></div>${chans}` : ''}
    ${gen.length ? `<div class="group">כללי</div><div class="item ${S.view === 'general' || (S.view === 'agent' && S.current && !S.current.personaId && !S.current.channelId) ? 'active' : ''}" data-general role="button" tabindex="0"><span class="em">🤖</span><span class="t">משימות בלי בוט</span>${genRun ? `<span class="run">${genRun}</span>` : `<span class="run" style="color:var(--dim)">${gen.length}</span>`}</div>` : ''}`;
}
function renderUsage() {
  const w = S.usage?.unifiedWindows;
  const names = { five_hour: '5 שעות', seven_day: 'שבועי', seven_day_opus: 'שבועי Opus', seven_day_sonnet: 'שבועי Sonnet' };
  if (!w) { $('#usage').innerHTML = '<div class="row"><span>שימוש בתוכנית</span><span>—</span></div>'; return; }
  $('#usage').innerHTML = Object.entries(w).slice(0, 3).map(([k, v]) => {
    const pct = Math.round((v.utilization || 0) * 100);
    const reset = v.resetsAt ? new Date(v.resetsAt * 1000).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', ...(k !== 'five_hour' ? { weekday: 'short' } : {}) }) : '';
    return `<div class="row"><span>שימוש ${names[k] || k}</span><span>${pct}%${reset ? ' · מתאפס ' + reset : ''}</span></div><div class="bar"><i style="width:${Math.min(pct, 100)}%;${pct > 85 ? 'background:var(--amber)' : ''}"></i></div>`;
  }).join('');
}
function renderSettings() {
  applyUI();
  $('#loginBtn').style.display = S.settings.isApp ? '' : 'none';
  $('#loginSw').classList.toggle('on', !!S.settings.launchAtLogin);
  const st = S.settings.slack?.state?.status || 'off';
  $('#slackDot').className = 'dot ' + ({ connected: 'running', connecting: 'stopped', error: 'error' }[st] || '');
  $('#slackDot').style.animation = 'none';
  if ($('#slackModal').classList.contains('open')) renderSlack();
}

/* ---------------- hover tooltip: the exact action a bot is doing ---------------- */
document.addEventListener('mouseover', e => {
  const el = e.target.closest?.('[data-tip]'), tip = $('#tip');
  if (!el) { tip.classList.remove('show'); return; }
  tip.textContent = el.dataset.tip;
  const r = el.getBoundingClientRect();
  tip.style.top = Math.max(8, r.top + r.height / 2 - 18) + 'px';
  tip.style.right = (innerWidth - r.left + 10) + 'px';
  tip.classList.add('show');
});

/* ---------------- attachments (📎 / drag & drop / paste) ---------------- */
S.attach = {};
const attKey = () => S.view === 'agent' ? 'a:' + S.current?.id : S.view === 'channel' ? 'c:' + S.channelView : S.view === 'persona' ? 'p:' + S.personaView : 'home';
const attList = k => (S.attach[k] ||= []);
function renderAtt(rowSel, k) {
  const row = $(rowSel); if (!row) return;
  row.innerHTML = attList(k).map((f, i) => `<span class="att ${f.uploading ? 'up' : ''}">📎<span title="${esc(f.name)}">${esc(f.name)}</span>${f.uploading ? '<i class="spin"></i>' : `<button type="button" data-rmatt="${i}" title="הסר">×</button>`}</span>`).join('');
  row.querySelectorAll('[data-rmatt]').forEach(b => b.onclick = e => { e.stopPropagation(); attList(k).splice(+b.dataset.rmatt, 1); renderAtt(rowSel, k); });
}
async function addFiles(files, rowSel, k) {
  for (const file of files) {
    const item = { name: file.name || `image-${Date.now()}.png`, uploading: true };
    attList(k).push(item); renderAtt(rowSel, k);
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'x-agent-app': '1', 'x-filename': encodeURIComponent(item.name) }, body: file });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'ההעלאה נכשלה');
      Object.assign(item, j.file, { uploading: false });
    } catch (e) { toast(e.message); attList(k).splice(attList(k).indexOf(item), 1); }
    renderAtt(rowSel, k);
    document.querySelectorAll('.send').forEach(b => { const t = b.closest('form')?.querySelector('textarea'); if (t) b.disabled = !t.value.trim() && !attList(k).length; });
  }
}
function wireAttach(form, ta, rowSel, k) {
  const btn = form.querySelector('#attachBtn'), inp = form.querySelector('#fileIn');
  btn?.addEventListener('click', e => { e.stopPropagation(); inp.click(); });
  inp?.addEventListener('change', () => { addFiles([...inp.files], rowSel, k); inp.value = ''; });
  form.addEventListener('dragover', e => { e.preventDefault(); form.classList.add('drag'); });
  form.addEventListener('dragleave', () => form.classList.remove('drag'));
  form.addEventListener('drop', e => { e.preventDefault(); form.classList.remove('drag'); if (e.dataTransfer?.files?.length) addFiles([...e.dataTransfer.files], rowSel, k); });
  ta.addEventListener('paste', e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs, rowSel, k); } });
  renderAtt(rowSel, k);
}
const readyFiles = k => attList(k).filter(f => !f.uploading && f.path).map(f => ({ name: f.name, path: f.path, size: f.size }));
const uploading = k => attList(k).some(f => f.uploading);

/* ---------------- composer ---------------- */
function deliverFields(d, idp) {
  return `<div class="field"><label>מייל (Gmail)</label><div class="in-row"><input class="inp ltr" id="${idp}Email" placeholder="name@company.com" value="${esc(d.email)}">${S.me.email ? `<button type="button" class="mini" data-me="${idp}Email">אליי</button>` : ''}</div></div>
  <div class="field"><label>סלאק</label><div class="in-row"><input class="inp" id="${idp}Slack" placeholder="#ערוץ, שם של אדם, או me" value="${esc(d.slack)}"><button type="button" class="mini" data-meslack="${idp}Slack">אליי</button></div><small>כשהבוט מסיים, התוצאה נשלחת אוטומטית ליעדים האלה.</small></div>`;
}
function composerHTML(isHome) {
  const a = S.current;
  const d = !isHome && a ? { model: a.model, effort: a.effort, perm: a.permissionMode } : draft();
  const dl = isHome ? draft().deliver : S.turnDeliver;
  // On the home screen a task goes to: auto-routing, a specific agent (its own defaults), or a general agent.
  const pSel = S.view === 'home' ? (S.personas.length ? S.draft.persona : 'none') : null;
  const usesPersonaDefaults = pSel && pSel !== 'none';
  const pSelP = personaOf(pSel);
  const personaChip = S.view === 'home' && S.personas.length ? `<div class="pick" data-pick="persona"><button type="button" class="set">${pSel === 'auto' ? '✨ <span>הבוט המתאים יבחר לבד</span>' : pSelP ? `<span>${esc(pname(pSelP))}</span>` : '🤖 <span>בוט כללי</span>'}</button><div class="pop wide">
      <button type="button" class="opt ${pSel === 'auto' ? 'sel' : ''}" data-v="auto"><b>✨ הבוט המתאים יבחר לבד<span class="ck">${ICON.check}</span></b><span>המשימה עוברת לבוט המתאים לפי התוכן</span></button>
      ${S.personas.map(p => `<button type="button" class="opt ${p.id === pSel ? 'sel' : ''}" data-v="${p.id}"><b>${esc(pname(p))}<span class="ck">${ICON.check}</span></b><span dir="auto">${esc(roleLine(p))}</span></button>`).join('')}
      <button type="button" class="opt ${pSel === 'none' ? 'sel' : ''}" data-v="none"><b>🤖 בוט כללי<span class="ck">${ICON.check}</span></b><span>בלי תפקיד מוגדר — בוחרים מודל והגדרות ידנית</span></button>
    </div></div>` : '';
  const cwdChip = S.view === 'home' && !usesPersonaDefaults ? `<div class="pick" data-pick="cwd"><button type="button">${ICON.folder}<span>${S.draft.cwd ? esc(S.draft.cwd.split('/').filter(Boolean).pop()) : 'תיקייה חדשה'}</span></button><div class="pop"><div class="field"><input class="inp ltr" id="cwdInput" placeholder="~/Projects/my-app" value="${esc(S.draft.cwd)}"><small>תיקיית העבודה של הבוט. ריק = תיקייה חדשה ונקייה לכל משימה.</small></div></div></div>` : '';
  return `<div class="composer-wrap">
    <div class="slash" id="slash"></div>
    <form class="composer" id="composer">
      <div class="att-row" id="attRow"></div>
      <textarea id="input" rows="1" dir="auto" placeholder="${S.view === 'persona' ? `כתוב ל${esc(personaOf(S.personaView)?.name || 'בוט')}…` : isHome ? 'כתוב כאן מה אתה צריך, במילים שלך…' : (a?.status === 'running' ? 'עובד על זה — מה שתכתוב יישלח כשיסיים' : isChat(a) ? `כתוב ל${esc(personaOf(a.personaId).name)}…` : 'כתוב הודעה…')}"></textarea>
      <div class="c-row">
        ${personaChip}
        <span class="c-more ${S.optsOpen || hasDeliver(dl) ? 'open' : ''}" id="cMore">
        ${usesPersonaDefaults ? '' : `<div class="pick" data-pick="model"><button type="button">${ICON.cpu}<span>${esc(modelLabel(d.model))}</span></button><div class="pop">${S.models.map(m => `<button type="button" class="opt ${m.id === d.model ? 'sel' : ''}" data-v="${m.id}"><b>${esc(m.label)}<span class="ck">${ICON.check}</span></b>${m.hint ? `<span>${esc(m.hint)}</span>` : ''}</button>`).join('')}</div></div>
        <div class="pick" data-pick="effort"><button type="button">${ICON.bolt}<span>${d.effort ? 'מאמץ ' + EFFORT_LABEL[d.effort] : 'מאמץ'}</span></button><div class="pop">${S.efforts.map(e => `<button type="button" class="opt ${e === d.effort ? 'sel' : ''}" data-v="${e}"><b>${EFFORT_LABEL[e]}<span class="ck">${ICON.check}</span></b></button>`).join('')}</div></div>
        <div class="pick" data-pick="perm"><button type="button">${ICON.shield}<span>${esc(permLabel(d.perm))}</span></button><div class="pop">${S.perms.map(p => `<button type="button" class="opt ${p.id === d.perm ? 'sel' : ''}" data-v="${p.id}"><b>${esc(p.label)}<span class="ck">${ICON.check}</span></b><span>${esc(p.hint)}</span></button>`).join('')}</div></div>`}
        ${usesPersonaDefaults ? '' : (() => { const on = S.view === 'agent' ? !!a?.chrome : !!draft().chrome; return `<div class="pick"><button type="button" id="chromeToggle" class="${on ? 'toggle-on' : ''}" title="${on ? 'הבוט יכול לפתוח טאבים, לגלול וללחוץ בכרום שלך' : 'לחץ כדי לתת לבוט גישה לכרום (תוסף Claude in Chrome)'}">${ICON.globe}<span>כרום${on ? ' ✓' : ''}</span></button></div>`; })()}
        <div class="pick" data-pick="deliver"><button type="button" class="${hasDeliver(dl) ? 'set' : ''}">${ICON.mail}<span>${esc(deliverLabel(dl))}</span></button><div class="pop wide">${deliverFields(dl, 'cd')}<div class="field" style="display:flex;gap:6px"><button type="button" class="mini" id="dlApply">אישור</button>${hasDeliver(dl) ? '<button type="button" class="mini" id="dlClear">ללא שליחה</button>' : ''}</div></div></div>
        ${cwdChip}
        <button type="button" class="icon-pick" id="slashBtn" title="פקודות ומיומנויות">/</button></span>
        <span style="flex:1"></span>
        <button type="button" class="icon-pick" id="optsBtn" title="הגדרות: מודל, מאמץ, הרשאות, כרום, שליחה למייל/סלאק">⋯</button><button type="button" class="icon-pick" id="attachBtn" title="צירוף קבצים (אפשר גם לגרור לכאן או להדביק צילום מסך)">📎</button><input type="file" id="fileIn" multiple hidden>
        <button class="send" id="sendBtn" type="submit" disabled title="שליחה (Enter)">${ICON.send}</button>
      </div>
    </form>

  </div>`;
}
function setDraft(k, v) {
  if (S.view === 'agent' && S.current) {
    const map = { model: 'model', effort: 'effort', perm: 'permissionMode' };
    S.current[map[k]] = v;
    api('/api/agents/' + S.current.id, { method: 'PATCH', body: { [map[k]]: v } }).catch(e => toast(e.message));
  } else if (S.view === 'persona' && S.pdraft) S.pdraft[k] = v;
  else { S.draft[k] = v; store.set(k, v); }
}
function readDeliver(idp) { return { email: ($('#' + idp + 'Email')?.value || '').trim(), slack: ($('#' + idp + 'Slack')?.value || '').trim() }; }
function wireMeButtons(root) {
  root.querySelectorAll('[data-me]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); $('#' + b.dataset.me).value = S.me.email; }));
  root.querySelectorAll('[data-meslack]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); $('#' + b.dataset.meslack).value = 'me'; }));
}
function wireComposer() {
  const form = $('#composer'), ta = $('#input'), send = $('#sendBtn');
  const isHome = S.view !== 'agent';
  const ak = attKey();
  wireAttach(form, ta, '#attRow', ak);
  $('#slashBtn')?.addEventListener('click', e => { e.stopPropagation(); const p = ta.selectionStart ?? ta.value.length, pre = ta.value.slice(0, p); ta.value = pre + (pre && !/\s$/.test(pre) ? ' /' : '/') + ta.value.slice(p); ta.focus(); ta.selectionStart = ta.selectionEnd = p + (pre && !/\s$/.test(pre) ? 2 : 1); ta.dispatchEvent(new Event('input')); });
  const saved = !isHome && S.current ? store.get('draft:' + S.current.id, '') : '';
  if (saved) ta.value = saved;
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'; send.disabled = !ta.value.trim() && !attList(ak).length; };
  ta.addEventListener('input', () => { fit(); slashCheck(); if (!isHome && S.current) store.set('draft:' + S.current.id, ta.value); });
  ta.addEventListener('keydown', e => {
    if (slashKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!send.disabled) form.requestSubmit(); }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (uploading(ak)) return toast('רגע — הקבצים עוד עולים');
    const files = readyFiles(ak);
    const prompt = ta.value.trim() || (files.length ? 'ראה את הקבצים המצורפים' : ''); if (!prompt) return;
    send.disabled = true;
    // clear right away: the server re-renders the thread (and a fresh composer) before this request returns
    const draftKey = !isHome && S.current ? 'draft:' + S.current.id : null;
    ta.value = ''; fit(); if (draftKey) store.set(draftKey, '');
    const restore = () => { const t2 = $('#input'); if (t2 && !t2.value) { t2.value = prompt; t2.dispatchEvent(new Event('input')); } if (draftKey) store.set(draftKey, prompt); };
    try {
      // the bot is waiting for an answer → what you type here IS the answer
      const q = !isHome && S.current ? pendFor(S.current).find(x => x.kind === 'question') : null;
      if (q && !files.length) { await api('/api/pending/' + q.id, { method: 'POST', body: { answer: prompt } }); toast('התשובה נשלחה — הבוט ממשיך'); send.disabled = false; return; }
      const cur = S.current, stale = !isHome && isChat(cur) && cur.status !== 'running' && (Date.now() - cur.updatedAt > 8 * 3600e3 || cur.messages.length > 40);
      if (stale) {
        const { agent } = await api('/api/agents', { method: 'POST', body: { prompt, personaId: cur.personaId, deliver: S.turnDeliver, files } });
        S.attach[ak] = []; store.set('draft:' + cur.id, ''); S.turnDeliver = { email: '', slack: '' };
        upsertSummary(agent); openAgent(agent.id, agent);
      } else if (!isHome && S.current) {
        const r = await api(`/api/agents/${S.current.id}/message`, { method: 'POST', body: { prompt, model: S.current.model, effort: S.current.effort, permissionMode: S.current.permissionMode, chrome: !!S.current.chrome, deliver: S.turnDeliver, files } });
        S.attach[ak] = []; renderAtt('#attRow', ak);
        if (r.queued) toast('הבוט באמצע עבודה — ההודעה בתור ותישלח ברגע שיסיים');
        store.set('draft:' + S.current.id, '');
        S.turnDeliver = { email: '', slack: '' };
        ta.value = ''; fit();
      } else {
        let body;
        if (S.view === 'persona') {
          const pd = S.pdraft;
          body = { prompt, personaId: S.personaView, model: pd.model, effort: pd.effort, permissionMode: pd.perm, chrome: !!pd.chrome, deliver: pd.deliver, files };
        } else {
          const sel = S.personas.length ? S.draft.persona : 'none';
          body = { prompt, deliver: S.draft.deliver, files };
          if (sel === 'none') {
            const cwd = ($('#cwdInput')?.value || '').trim(); S.draft.cwd = cwd; store.set('cwd', cwd);
            Object.assign(body, { personaId: null, model: S.draft.model, effort: S.draft.effort, permissionMode: S.draft.perm, chrome: !!S.draft.chrome, cwd });
          } else body.personaId = sel;
          if (sel === 'auto') { send.innerHTML = '<i class="spin" style="border-top-color:#000"></i>'; }
        }
        const { agent } = await api('/api/agents', { method: 'POST', body });
        draft().deliver = { email: '', slack: '' }; S.attach[ak] = [];
        upsertSummary(agent);
        openAgent(agent.id, agent);
        if (agent.routed) { const p = personaOf(agent.personaId); toast(`${p ? `נשלח ל${p.name}` : 'נשלח לבוט כללי'}${agent.routed.why ? ' — ' + agent.routed.why : ''}`); }
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      }
    } catch (err) { toast(err.message); restore(); const sb = $('#sendBtn'); if (sb) { sb.disabled = false; sb.innerHTML = ICON.send; } }
  });
  $('#optsBtn')?.addEventListener('click', e => { e.stopPropagation(); S.optsOpen = !S.optsOpen; $('#cMore')?.classList.toggle('open', S.optsOpen); });
  $('#chromeToggle')?.addEventListener('click', e => {
    e.stopPropagation();
    if (S.view === 'agent' && S.current) { S.current.chrome = !S.current.chrome; api('/api/agents/' + S.current.id, { method: 'PATCH', body: { chrome: S.current.chrome } }).catch(er => toast(er.message)); }
    else { const d = draft(); d.chrome = !d.chrome; if (S.view === 'home') store.set('chrome', d.chrome); }
    refreshComposerChips();
  });
  form.querySelectorAll('.pick').forEach(p => {
    const btn = p.querySelector(':scope > button'), pop = p.querySelector('.pop');
    if (!pop) return;
    btn.addEventListener('click', e => { e.stopPropagation(); const was = pop.classList.contains('open'); closePops(); if (!was) { pop.classList.toggle('down', isHome && p.getBoundingClientRect().top < 380); pop.classList.add('open'); pop.querySelector('input')?.focus(); } });
    pop.addEventListener('click', e => {
      e.stopPropagation();
      const o = e.target.closest('.opt'); if (!o) return;
      setDraft(p.dataset.pick, o.dataset.v);
      closePops(); refreshComposerChips();
    });
  });
  const applyDeliver = v => { if (isHome) draft().deliver = v; else S.turnDeliver = v; closePops(); refreshComposerChips(); };
  $('#dlApply')?.addEventListener('click', e => { e.stopPropagation(); applyDeliver(readDeliver('cd')); });
  $('#dlClear')?.addEventListener('click', e => { e.stopPropagation(); applyDeliver({ email: '', slack: '' }); });
  ['#cdEmail', '#cdSlack'].forEach(s => $(s)?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyDeliver(readDeliver('cd')); } }));
  wireMeButtons(form);
  const ci = $('#cwdInput');
  if (ci) ci.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); S.draft.cwd = ci.value.trim(); store.set('cwd', S.draft.cwd); closePops(); refreshComposerChips(); ta.focus(); } });
  fit();
  setTimeout(() => ta.focus(), 30);
}
function refreshComposerChips() {
  const v = $('#input')?.value || '';
  const wrap = $('.composer-wrap'); if (!wrap) return;
  wrap.outerHTML = composerHTML(S.view !== 'agent');
  wireComposer(); const t = $('#input'); t.value = v; t.dispatchEvent(new Event('input'));
}
function closePops() { document.querySelectorAll('.pop.open').forEach(p => p.classList.remove('open')); }
document.addEventListener('click', () => closePops());

/* slash autocomplete */
let slashSel = 0, slashItems = [];
function slashCheck() {
  const ta = $('#input'), box = $('#slash'); if (!ta || !box) return;
  const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s)\/([\w:.\-]*)$/);
  const cmds = S.caps?.commands?.length ? S.caps.commands : (S.caps?.skills || []).map(n => ({ name: n, description: '' }));
  if (!m || !cmds.length) { box.classList.remove('open'); slashItems = []; return; }
  const q = m[2].toLowerCase();
  slashItems = cmds.filter(c => c.name.toLowerCase().includes(q)).slice(0, 40);
  slashSel = 0;
  if (!slashItems.length) { box.classList.remove('open'); return; }
  box.innerHTML = slashItems.map((c, i) => `<button type="button" class="opt ${i === 0 ? 'hl' : ''}" data-i="${i}"><b>/${esc(c.name)}</b>${c.description ? `<span dir="auto">${esc(c.description.slice(0, 140))}</span>` : ''}</button>`).join('');
  box.classList.add('open');
  box.querySelectorAll('.opt').forEach(o => o.addEventListener('mousedown', e => { e.preventDefault(); slashPick(+o.dataset.i); }));
}
function slashPick(i) {
  const ta = $('#input'); const c = slashItems[i]; if (!c) return;
  const pos = ta.selectionStart, before = ta.value.slice(0, pos).replace(/\/[\w:.\-]*$/, '/' + c.name + ' ');
  ta.value = before + ta.value.slice(pos); ta.selectionStart = ta.selectionEnd = before.length;
  $('#slash').classList.remove('open'); slashItems = []; ta.dispatchEvent(new Event('input')); ta.focus();
}
function slashKey(e) {
  if (!slashItems.length || !$('#slash').classList.contains('open')) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + slashItems.length) % slashItems.length;
    $('#slash').querySelectorAll('.opt').forEach((o, i) => o.classList.toggle('hl', i === slashSel));
    $('#slash').querySelectorAll('.opt')[slashSel].scrollIntoView({ block: 'nearest' }); return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); slashPick(slashSel); return true; }
  if (e.key === 'Escape') { $('#slash').classList.remove('open'); slashItems = []; return true; }
  return false;
}

/* ---------------- home ---------------- */
const SUGGEST = [
  'מה חשוב לי היום במייל?',
  'מה יש לי ביומן מחר?',
  'תכתוב לי הודעת תודה קצרה ללקוח',
  'תשווה לי בין 3 מכונות קפה עד ₪1,000',
];
function greeting() { const h = new Date().getHours(); return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב'; }
const SRC_ICON = { email: '📨', calendar: '📅', slack: '💬', activity: '📋', goal: '🎯' };
function suggCardHTML(x) {
  const p = personaOf(x.personaId), open = S.suggEdit === x.id;
  return `<div class="sugg" data-sugg="${x.id}"><div class="sg-h">${p ? personaAvatar(p, 30) : avatarHTML(null, 'idle', 30)}<div class="t"><b dir="auto">${esc(x.title)}</b><span dir="auto">${SRC_ICON[x.source] || '💡'} ${esc(x.why || '')}</span></div></div>
    ${open ? `<textarea class="inp" data-sg-task dir="auto" style="min-height:110px;margin-top:8px">${esc(x.task)}</textarea><select class="inp" data-sg-p style="width:auto;margin-top:6px"><option value="">🤖 בוט כללי</option>${S.personas.map(pp => `<option value="${pp.id}" ${pp.id === x.personaId ? 'selected' : ''}>${esc(pname(pp))}</option>`).join('')}</select>` : ''}
    <div class="acts"><button class="approve" data-sg-go>${p ? `${esc(p.name)} — תטפל בזה` : 'בצע'}</button><button class="ghost" data-sg-edit>${open ? 'סגור עריכה' : 'ערוך'}</button><button class="ghost" data-sg-no>לא רלוונטי</button></div></div>`;
}
function suggHTML() {
  const now = Date.now(), list = (S.suggestions || []).filter(x => x.status === 'new' && !(x.until && x.until < now) && now - x.ts < 72 * 3600e3).sort((a, b) => (a.until || 9e15) - (b.until || 9e15) || b.ts - a.ts);
  const scan = S.agents.find(a => a.title === '💡 סריקה יזומה' && a.status === 'running');
  const pa = S.settings.proactive || {};
  if (!list.length && !scan) return ''; // nothing to show → no empty section
  return `<div class="dash-sec"><div class="sec-h"><b>💡 הצעות בשבילך</b><span>${scan ? '<i class="spin"></i> הצוות סורק מיילים, יומן וסלאק…' : list.length ? `${list.length} דברים שהצוות יכול להוריד ממך` : pa.enabled ? `הסריקה הבאה ${pa.time || '08:10'}` : ''}</span><span style="flex:1"></span>${scan ? `<button class="mini" data-open="${scan.id}">צפה</button>` : '<button class="mini" data-scan>סרוק עכשיו</button>'}</div>
    ${list.slice(0, S.sgAll ? 99 : 4).map(suggCardHTML).join('')}${list.length > 4 ? `<button class="st-more" data-sg-all>${S.sgAll ? 'הצג פחות' : `עוד ${list.length - 4} הצעות`}</button>` : ''}${list.length ? '' : (scan ? '' : '<div class="hint-line" style="text-align:start;margin:0">אין הצעות פתוחות. כל בוקר הצוות עובר על המיילים, היומן והסלאק ומציע דברים שאפשר לקחת ממך.</div>')}</div>`;
}
/* ---- Slack tasks: Claude's daily checklist, with a brain ---- */
const ST_KIND = { reply: '💬 מחכים לתשובה שלך', decide: '⚖️ החלטה שלך', meet: '📅 פגישה', watch: '👀 מעקב', waiting: '⏳ מחכה לאחרים' };
function stRowHTML(t) {
  const p = personaOf(t.personaId), open = S.stEdit === t.id, a = t.agentId && S.agents.find(x => x.id === t.agentId);
  const done = t.status === 'done', stale = t.status === 'stale', closed = done || stale, mon = t.kind === 'watch' || t.kind === 'waiting';
  const st = t.status === 'working' ? `<span class="st-badge working"><i class="spin"></i> ${p ? esc(p.name) : 'בוט'} עובד על זה</span>`
    : t.status === 'ready' ? `<span class="st-badge ready">✓ ${p ? esc(p.name) : 'הבוט'} סיים</span>${t.reportState === 'sent' ? '<span class="st-badge" title="נשלח עדכון ל‑Claude ב‑DM בסלאק">📨 דווח ל‑Claude</span>' : t.reportState === 'sending' ? '<span class="st-badge"><i class="spin"></i> מדווח ל‑Claude</span>' : t.reportState === 'failed' ? '<span class="st-badge failed">הדיווח ל‑Claude נכשל</span>' : ''}`
    : t.status === 'failed' ? '<span class="st-badge failed">⚠️ נתקע</span>' : closed ? '' : t.who === 'you' && !mon ? '<span class="st-badge you">רק אתה</span>' : '';
  const chips = closed ? '' : `${t.due ? `<span class="st-badge due ${t.priority === 1 ? 'hot' : ''}">⏰ ${esc(t.due)}</span>` : ''}${ST_KIND[t.kind] && !mon ? `<span class="st-badge">${ST_KIND[t.kind]}</span>` : ''}${t.src === 'dm' ? '<span class="st-badge" title="עלה בשיחה שלך עם Claude בסלאק ולא בצ׳ק ליסט">💬 מהשיחה</span>' : ''}`;
  const label = mon ? 'תבדוק מה המצב' : t.who === 'bot' ? 'תטפל בזה' : 'תכין לי';
  const go = closed ? '' : t.status === 'working' || t.status === 'ready' || t.status === 'failed'
    ? `${a ? `<button class="mini" data-open="${a.id}">פתח</button>` : ''}${t.status !== 'working' ? `<button class="mini ghost" data-st-edit>שוב</button>` : ''}`
    : `<button class="mini st-go ${t.who === 'bot' || mon ? 'bot' : ''}" data-st-run title="${p ? esc(p.name) + ' יטפל בזה' : 'בוט כללי יטפל בזה'}${t.who === 'you' && !mon ? ' — יכין לך מה שאפשר' : ''}">${p ? personaAvatar(p, 18) : '🤖'} ${label}</button><button class="mini ghost" data-st-edit title="בחר בוט / הוסף הנחיה">⋯</button>`;
  const info = t.result && !closed ? `<div class="st-res" dir="auto">${esc(t.result)}</div>`
    : closed ? (t.autoDone || t.evidence ? `<div class="st-ev" dir="auto">🧠 ${esc(t.autoDone || t.evidence)}</div>` : '')
    : (t.why || t.next) ? `${t.why ? `<div class="st-why" dir="auto">${esc(t.why)}</div>` : ''}${t.next ? `<div class="st-next" dir="auto"><b>הצעד הבא:</b> ${esc(t.next)}</div>` : ''}`
    : t.detail ? `<div class="st-d" dir="auto">${esc(t.detail)}</div>` : '';
  return `<div class="stask ${closed ? 'done' : ''} ${t.status} ${t.priority === 1 && !closed ? 'p1' : ''}" data-st="${t.id}">
    <button class="st-check ${done ? 'on' : ''}" data-st-done title="${done ? 'סמן כלא בוצע' : 'סמן כבוצע (מתעדכן גם בסלאק)'}">${done ? '✓' : ''}</button>
    <div class="st-body"><div class="st-t" dir="auto">${t.link ? `<a href="${esc(t.link)}" target="_blank" rel="noopener">${esc(t.title)}</a>` : esc(t.title)} ${st}${chips}${t.syncError ? `<span class="st-badge failed">${esc(t.syncError)}</span>` : ''}</div>
      ${info}
      ${open ? `<div class="st-edit"><select class="inp" data-st-p style="width:auto"><option value="">🤖 בוט כללי</option>${S.personas.map(pp => `<option value="${pp.id}" ${pp.id === t.personaId ? 'selected' : ''}>${esc(pname(pp))}</option>`).join('')}</select><input class="inp" data-st-extra dir="auto" placeholder="הנחיה נוספת (לא חובה) — למשל: רק תכין טיוטה"><button class="mini go" data-st-run>שלח</button></div>` : ''}</div>
    <div class="st-acts">${go}</div></div>`;
}
document.addEventListener('toggle', e => { if (e.target.matches?.('[data-st-watch]')) S.stWatch = e.target.open; }, true);
function stasksHTML() {
  const x = S.stasks || {}, c = x.conf || {};
  if (c.enabled === false) return '';
  const tasks = x.tasks || [], pr = t => t.priority || 2, byP = (a, b) => pr(a) - pr(b) || (b.status === 'working') - (a.status === 'working');
  const open = tasks.filter(t => t.status !== 'done' && t.status !== 'stale'), done = tasks.filter(t => t.status === 'done'), stale = tasks.filter(t => t.status === 'stale');
  const mon = t => t.kind === 'watch' || t.kind === 'waiting';
  const act = open.filter(t => !mon(t)).sort(byP), watch = open.filter(mon).sort(byP);
  const now = act.filter(t => pr(t) === 1), rest = act.filter(t => pr(t) !== 1);
  const auto = done.filter(t => t.autoDone).length;
  const head = `<div class="sec-h"><b>📋 המשימות שלי</b><span>${x.syncing ? '<i class="spin"></i> עובר על הצ׳ק ליסט, השיחה עם Claude, השרשורים והיומן…' : tasks.length ? `${act.length} לטיפול${watch.length ? ` · ${watch.length} במעקב` : ''} · ${done.length} בוצעו${auto ? ` (${auto} זוהו לבד)` : ''}${x.syncedAt ? ' · עודכן ' + fmtWhen(x.syncedAt) : ''}` : 'הצ׳ק ליסט היומי ש‑Claude מנהל לך בסלאק'}</span><span style="flex:1"></span>${x.syncing ? '' : '<button class="mini" data-st-sync>סנכרן</button>'}</div>`;
  const grp = (title, list, cls = '') => list.length ? `<div class="st-sec ${cls}">${title}</div>${list.map(stRowHTML).join('')}` : '';
  const LIM = S.stAll ? 999 : 6, restShown = rest.slice(0, Math.max(0, LIM - now.length)), hidden = rest.length - restShown.length;
  const body = !tasks.length ? `<div class="hint-line" style="text-align:start;margin:0">${x.error ? '⚠️ ' + esc(x.error) : x.syncing ? '' : 'עוד לא סונכרן. לחץ "סנכרן" — אקרא את המשימות מה‑DM שלך עם Claude בסלאק.'}</div>`
    : grp('🔥 קודם כל — היום', now, 'hot') + grp(now.length ? 'אחר כך' : 'לטיפול', restShown)
      + (hidden > 0 ? `<button class="st-more" data-st-all>עוד ${hidden} משימות</button>` : S.stAll && act.length > 6 ? '<button class="st-more" data-st-all>הצג פחות</button>' : '')
      + (watch.length ? `<details class="st-donebox" ${S.stWatch ? 'open' : ''} data-st-watch><summary>👀 ${watch.length} במעקב — לא דורשות ממך כלום כרגע</summary>${watch.map(stRowHTML).join('')}</details>` : '')
      + (stale.length ? `<details class="st-donebox"><summary>💤 ${stale.length} כבר לא רלוונטיות</summary>${stale.map(stRowHTML).join('')}</details>` : '')
      + (done.length ? `<details class="st-donebox"><summary>✓ ${done.length} בוצעו${auto ? ` · 🧠 ${auto} זוהו לבד` : ''}</summary>${done.map(stRowHTML).join('')}</details>` : '')
      + (x.error ? `<div class="hint-line" style="text-align:start;margin:6px 0 0">⚠️ ${esc(x.error)}</div>` : '');
  return `<div class="dash-sec stasks">${head}${body}</div>`;
}
function dashHTML() {
  // waiting for you → team → what got done (async: interrupt only when needed)
  const pend = S.pending;
  const since = Date.now() - 24 * 3600e3;
  const done = S.agents.filter(a => a.status !== 'running' && a.updatedAt >= since && !a.parentId && !a.channelId && !HIDDEN_SRC.includes(a.source)).slice(0, 8);
  const failed = done.filter(a => a.status === 'error').length;
  const team = S.personas.length ? `<div class="dash-sec team-sec"><div class="sec-h"><b>הצוות שלך</b><span>${S.personas.filter(p => ['working', 'thinking', 'waiting', 'paused'].includes(presence(p.id).state)).length} פעילים עכשיו</span></div>
    <div class="roster">${byRecent(S.personas).map(p => { const pr = presence(p.id); const ac = ['working', 'thinking', 'waiting', 'paused'].includes(pr.state) ? actText(pr.task) : pr.task ? `אחרון: ${pr.task.title}` : (roleLine(p)); return `<button class="mate" data-gop="${p.id}">${personaAvatar(p, 44)}<span class="info"><span class="nm" dir="auto">${esc(p.name)}</span><span class="st-label ${pr.state}">${PRESENCE_LABEL[pr.state]}</span><span class="ac" dir="auto" title="${esc(ac)}">${esc(ac)}</span></span></button>`; }).join('')}<button class="mate add" data-addp>+ בוט חדש</button></div></div>`
    : `<div class="dash-sec"><div class="sec-h"><b>הצוות שלך</b></div><button class="mate add" data-addp style="padding:18px">+ הגדר את הבוט הראשון — מתכנת, מנהל קמפיינים, עוזר אישי…</button></div>`;
  const brief = `<div class="dash-sec"><div class="sec-h"><b>${pend.length ? '✋ צריך אותך' : '✓ שום דבר לא מחכה לך'}</b><span>${pend.length ? `${pend.length === 1 ? 'בוט אחד צריך' : pend.length + ' בוטים צריכים'} תשובה או אישור כדי להמשיך` : ''}${done.length ? ` · ${done.length} משימות טופלו ב‑24 השעות האחרונות${failed ? ` (${failed} נכשלו)` : ''}` : ''}</span></div>
    <div id="pendList">${pend.map(pendingCardHTML).join('')}</div></div>`;
  const feed = done.length ? `<div class="dash-sec feed-sec"><div class="sec-h"><b>מה טופל</b></div><div class="feed">${done.map(a => { const p = personaOf(a.personaId); return `<button class="trow" data-open="${a.id}">${avatarHTML(p, stateOfTask(a), 24)}<span class="tt" dir="auto">${p ? esc(p.name) + ' · ' : ''}${esc(a.title)}</span><span class="pv" dir="auto">${esc(a.preview || '')}</span><span class="tm">${fmtWhen(a.updatedAt)}</span></button>`; }).join('')}</div></div>` : '';
  return brief + team + suggHTML() + stasksHTML() + feed;
}
// simple view: the team as a row of big faces (tap = open the chat), like the top of a messaging app
function favsHTML() {
  const ps = byRecent(S.personas).slice(0, 7);
  return `<div class="favs">${ps.map(p => { const st = presence(p.id).state, busy = ['working', 'thinking'].includes(st), wait = st === 'waiting'; return `<button class="fav" data-pid="${p.id}" title="${esc(roleLine(p))}"><span class="fav-av">${personaAvatar(p, 58)}${busy ? '<i class="fav-dot live"></i>' : wait ? '<i class="fav-dot warn"></i>' : ''}</span><span class="fav-nm" dir="auto">${esc(p.name)}</span></button>`; }).join('')}<button class="fav add" data-addp><span class="fav-av"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span><span class="fav-nm">בוט חדש</span></button></div>`;
}
function renderDash() { const d = $('#dash'); if (d && S.view === 'home') { const typing = typingInPending('#dash .pcard') || (/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && document.activeElement.closest('.sugg, .stask')); if (!typing) d.innerHTML = dashHTML(); } }
function renderHome() {
  S.view = 'home'; S.current = null; S.personaView = null;
  if (S.draft.persona !== 'auto' && S.draft.persona !== 'none' && !personaOf(S.draft.persona)) S.draft.persona = 'auto';
  $('#main').innerHTML = `<div class="topbar home-top"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div>
  <div class="home dash">
    ${S.claudeFound === false ? '<div class="warn">לא נמצא Claude Code במחשב. התקן אותו מ‑claude.com/claude-code, הרץ <code>claude</code> בטרמינל כדי להתחבר עם החשבון שלך, ואז פתח מחדש את Agent Hub.</div>' : ''}
    <h1 class="home-hi">${greeting()} 👋</h1><div class="home-sub">${S.pending.length ? `יש ${S.pending.length === 1 ? 'דבר אחד' : S.pending.length + ' דברים'} שמחכים לך — למטה` : S.personas.length ? 'מה תרצה שהבוטים יעשו היום?' : 'כתוב מה אתה צריך, או הקם קודם את הצוות שלך'}</div>
    ${composerHTML(true)}
    ${isSimple() && S.personas.length ? favsHTML() : ''}
    ${S.personas.length ? '' : `<div class="suggest">${SUGGEST.map(s => `<button type="button" dir="auto">${esc(s)}</button>`).join('')}</div>`}
    <div id="dash" style="display:contents">${dashHTML()}</div>
  </div>`;
  wireComposer(); wireTop();
  document.querySelectorAll('.suggest button').forEach(b => b.addEventListener('click', () => { const ta = $('#input'); ta.value = b.textContent; ta.dispatchEvent(new Event('input')); ta.focus(); }));
  renderList();
  history.replaceState(null, '', '#');
}
function wireTop() {
  $('#main')?.classList.remove('chat-mode', 'bp-open'); $('#menuT')?.addEventListener('click', e => { e.stopPropagation(); $('#app').classList.toggle('nav'); }); }

/* ---------------- persona (agent) page ---------------- */
function personaTasksHTML(p) {
  const tasks = S.agents.filter(a => a.personaId === p.id && !a.channelId);
  const groups = S.channels.filter(c => c.members.includes(p.id));
  const gl = groups.length ? `<div class="section-t">💬 בקבוצות</div><div class="filechips" style="margin-bottom:12px">${groups.map(c => `<button data-gochan="${c.id}"># ${esc(c.emoji ? c.emoji + ' ' : '')}${esc(c.name)}</button>`).join('')}</div>` : '';
  if (!tasks.length) return gl + '<div class="hint-line">עוד אין שיחות אישיות עם הבוט הזה. משימות שתעביר אליו כאן, מהמסך הראשי או מסלאק — יופיעו כאן. מה שקורה בקבוצות נשאר בקבוצות.</div>';
  return gl + `<div class="section-t">שיחות אישיות עם ${esc(p.name)}</div>` + tasks.slice(0, 50).map(a => `<button class="trow" data-open="${a.id}"><span class="dot ${a.status}"></span><span class="tt" dir="auto">${esc(a.title)}</span>${a.source === 'slack' ? '<span class="tm">סלאק</span>' : a.source === 'schedule' ? '<span class="tm">⏰</span>' : ''}<span class="tm">${fmtWhen(a.updatedAt)}</span></button>`).join('');
}
function personaTasksHTML_old(p) {
  const tasks = S.agents.filter(a => a.personaId === p.id);
  if (!tasks.length) return '<div class="hint-line">עוד אין משימות לבוט הזה. כל משימה שתעביר אליו — מכאן, מהמסך הראשי או מסלאק — תופיע כאן.</div>';
  return `<div class="section-t">משימות של ${esc(p.name)}</div>` + tasks.slice(0, 50).map(a => `<button class="trow" data-open="${a.id}"><span class="dot ${a.status}"></span><span class="tt" dir="auto">${esc(a.title)}</span>${a.source === 'slack' ? '<span class="tm">סלאק</span>' : a.source === 'schedule' ? '<span class="tm">⏰</span>' : ''}<span class="tm">${fmtWhen(a.updatedAt)}</span></button>`).join('');
}
function renderPersona(id) {
  const p = personaOf(id); if (!p) return renderHome();
  if (S.personaView !== id || !S.pdraft) S.pdraft = { model: p.model, effort: p.effort || '', perm: p.permissionMode || 'auto', chrome: !!p.chrome, deliver: { email: '', slack: '' } };
  S.view = 'persona'; S.current = null; S.personaView = id;
  const firstLine = roleLine(p);
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button><div class="title"></div>
      <button class="chip" id="pReveal" title="תיקיית העבודה והזיכרון של הבוט">${ICON.folder.replace('<svg', '<svg width="13" height="13"')} תיקייה</button>
      <button class="chip" data-teach="${p.id}">🎓 ללמד בהדגמה</button>
      <button class="chip" id="pSched">${ICON.clock} משימה קבועה</button>
      <button class="chip" id="pEdit">✏️ מה הוא עושה</button></div>
    <div class="home" style="justify-content:flex-start;padding-top:7vh">
      <div class="persona-head"><span id="pAv">${personaAvatar(p, 60)}</span><div style="min-width:0"><h1 dir="auto">${esc(p.name)}</h1><div class="role" dir="auto">${esc(roleLine(p, 400))}</div><div class="st-label" id="pState"></div></div></div>
      ${pageIntro('profile', 'זה הדף של הבוט: מה הוא עושה, השיחות איתו והשגרות שלו. כדי לדבר איתו — פשוט כתוב בתיבה למטה.')}
      <div class="task-list" id="pPend">${S.pending.filter(x => x.personaId === p.id).map(pendingCardHTML).join('')}</div>
      ${composerHTML(true)}
      <div class="ex-row" id="pEx"></div>
      <div class="task-list" id="pTasks">${personaTasksHTML(p)}</div>
      <div class="task-list" id="pRoutines">${(() => { const rs = S.schedules.filter(x => x.personaId === p.id); return rs.length ? `<div class="section-t">⏰ השגרות של ${esc(p.name)} (${rs.length}/50)</div>` + rs.map(x => `<button class="trow" data-routine="${x.id}"><span class="dot ${x.enabled ? (x.lastStatus || 'idle') : 'stopped'}"></span><span class="tt" dir="auto">${esc(x.name)}</span><span class="tm">${esc(freqText(x.freq))}</span><span class="tm">${x.enabled && x.nextRunAt ? 'הבא: ' + fmtWhen(x.nextRunAt) : 'כבויה'}</span></button>`).join('') : ''; })()}</div>
      <div class="task-list" id="pFiles"></div>
    </div>`;
  updatePersonaLive();
  api(`/api/personas/${p.id}/files`).then(r => {
    const el = $('#pFiles'); if (!el || S.personaView !== p.id) return;
    el.innerHTML = `<div class="section-t">📦 קבצים ש${esc(p.name)} יצר</div>` + (r.files.length ? `<div class="files">${r.files.slice(0, 20).map(f => `<button data-file="${esc(f.path)}" title="${esc(f.path)}"><span>${/\.(png|jpe?g|gif|webp)$/i.test(f.rel) ? '🖼' : /\.(pdf|docx?|pptx?|xlsx?|csv)$/i.test(f.rel) ? '📄' : /\.(md|txt)$/i.test(f.rel) ? '📝' : '📁'}</span><span class="fn">${esc(f.rel)}</span><span class="tm">${fmtWhen(f.mtime)}</span></button>`).join('')}</div>` : '<div class="hint-line">עוד אין קבצים. דוחות, קוד ומסמכים שהבוט ייצור יופיעו כאן.</div>');
  }).catch(() => {});
  wireComposer(); wireTop(); renderList();
  loadExamples(p);
  $('#pEdit').addEventListener('click', () => openPersonaEditor(p));
  $('#pReveal').addEventListener('click', () => api('/api/reveal', { method: 'POST', body: { path: p.cwd || `${S.workspaces}/agent-${p.handle || p.id}` } }).catch(e => toast(e.message)));
  $('#pSched').addEventListener('click', () => openSchedEditor(null, { personaId: p.id, model: p.model, permissionMode: p.permissionMode, effort: p.effort }));
  history.replaceState(null, '', '#p-' + id);
}

/* ---------------- channels: you + several agents in one conversation ---------------- */
function replyHTML(t) {
  const p = personaOf(t.personaId), st = stateOfTask(t);
  const parent = t.parentId && S.agents.find(x => x.id === t.parentId);
  const from = parent && personaOf(parent.personaId);
  const pend = S.pending.filter(x => x.agentId === t.id).map(pendingCardHTML).join('');
  const body = t.status === 'running'
    ? `<div class="st-label ${st}" dir="auto">${PRESENCE_LABEL[st]}${actText(t) ? ' · ' + esc(actText(t)) : ''}</div>`
    : t.result ? (isLongText(t.result) ? `<div class="art" style="margin:4px 0"><div class="ah"><div class="ai">📄</div><div class="at"><b dir="auto">${esc(plainOf((t.result.match(/^#{1,3}\s*(.+)$/m) || [])[1] || t.result.slice(0, 60)))}</b><span>דוח · ${plainOf(t.result).split(' ').length} מילים</span></div><button class="primary" style="padding:6px 14px;font-size:13px" data-open="${t.id}">פתח</button></div></div>` : `<div class="md">${md(t.result.length > 1400 ? t.result.slice(0, 1400) + '…' : t.result)}</div>`)
    : t.status === 'error' ? '<div class="st-label blocked">נתקל בשגיאה</div>' : '';
  const handoff = t.parentId && from ? `<div class="handoff">${personaAvatar(from, 22)}<b dir="auto">${esc(from.name)}</b><span class="arr">←</span>${p ? personaAvatar(p, 22) : ''}<b dir="auto">${esc(p ? p.name : 'בוט')}</b><span class="ht" dir="auto">${esc((t.channelText || t.title).replace(/^↪\s*/, '').slice(0, 400))}</span></div>` : '';
  return `${handoff}<div class="post ${t.parentId ? 'sub' : ''}"><div class="who">${p ? personaAvatar(p, 36) : avatarHTML(null, st, 36)}</div><div class="body"><div class="nm" dir="auto">${p ? esc(p.name) : 'בוט'}${from ? `<span class="tm">משימה מ${esc(from.name)}</span>` : ''}<span class="tm">${fmtWhen(t.updatedAt)}</span></div>
    <div class="reply">${body}${pend}<button class="more" data-open="${t.id}">${t.turns > 1 ? `שרשור · ${t.turns} הודעות` : 'פתח שרשור'} ›</button></div></div></div>`;
}
function channelFeedHTML(ch) {
  // WhatsApp-style: the group's own conversation — what happens in the group stays in the group
  const goal = ch.goal ? `<div class="goal-card"><span class="gi">🎯</span><div><b>היעד של הקבוצה</b><div dir="auto">${esc(ch.goal)}</div>${personaOf(ch.lead) ? `<span class="st-label">מוביל: ${esc(personaOf(ch.lead).name)}</span>` : ''}</div></div>` : '';
  const log = ch.log || [];
  const members = S.agents.filter(a => a.channelId === ch.id && (a.member || a.parentId));
  if (!log.length && !members.some(a => a.status === 'running')) return goal + `<div class="hint-line" style="margin-top:8vh">זו תחילת הקבוצה #${esc(ch.name)}. כתוב משימה — ${personaOf(ch.lead) ? esc(personaOf(ch.lead).name) + ' (המוביל) יפרק אותה ויחלק' : 'הבוט המתאים יקח אותה'}, והבוטים יעבירו משימות זה לזה כאן. פנייה ישירה: @.</div>`;
  const av = (id, size) => { const p = personaOf(id); return p ? personaAvatar(p, size) : avatarHTML(null, 'idle', size); };
  const rows = log.map(x => {
    if (x.kind === 'user') return `<div class="post me"><div class="who">🙂</div><div class="body"><div class="nm">אתה<span class="tm">${fmtWhen(x.ts)}</span>${(x.to || []).length && (x.to || []).length < ch.members.length ? `<span class="tm">→ ${x.to.map(id => esc(personaOf(id)?.name || '')).join(', ')}</span>` : ''}</div><div class="txt" dir="auto">${esc(x.text)}</div>${(x.files || []).length ? `<div class="ufiles">${x.files.map(f => `<button data-file="${esc(f.path)}">📎 ${esc(f.name)}</button>`).join('')}</div>` : ''}</div></div>`;
    if (x.kind === 'reset') return `<div class="reset-row"><span>↺ התחילה שיחה חדשה · ${fmtWhen(x.ts)}</span>${x.text ? `<details><summary>מה הבוטים זוכרים (סיכום)</summary><div class="md">${md(x.text)}</div></details>` : ''}</div>`;
    if (x.kind === 'handoff') return `<div class="handoff">${av(x.from, 22)}<b dir="auto">${esc(personaOf(x.from)?.name || 'בוט')}</b><span class="arr">←</span>${av(x.to, 22)}<b dir="auto">${esc(personaOf(x.to)?.name || 'בוט')}</b><span class="tm" style="margin-inline-start:auto">${fmtWhen(x.ts)}</span><span class="ht" dir="auto">${esc(x.task)}</span></div>`;
    if (x.kind === 'ask') {
      const names = x.all ? 'את כל הקבוצה' : (x.to || []).map(id => esc(personaOf(id)?.name || 'בוט')).join(', ');
      const waiting = (x.to || []).filter(id => !(x.answers || []).some(r => r.personaId === id));
      return `<div class="gask"><div class="gq">${av(x.from, 24)}<div><div class="nm"><b dir="auto">${esc(personaOf(x.from)?.name || 'בוט')}</b> שואל ${names}<span class="tm">🤔 התייעצות · ${fmtWhen(x.ts)}</span></div><div class="md">${md(x.question || '')}</div></div></div>
        ${(x.answers || []).map(r => `<div class="ga">${av(r.personaId, 22)}<div><div class="nm"><b dir="auto">${esc(personaOf(r.personaId)?.name || 'בוט')}</b>${r.ok ? '' : '<span class="tm">לא הצליח לענות</span>'}</div>${r.ok ? `<div class="md">${md(r.text)}</div>` : ''}</div></div>`).join('')}
        ${waiting.map(id => `<div class="ga wait">${av(id, 22)}<span class="live-line"><i class="spin p"></i>${esc(personaOf(id)?.name || 'בוט')} חושב על זה…</span></div>`).join('')}</div>`;
    }
    if (x.kind === 'review') {
      const by = esc(personaOf(x.by)?.name || 'בוט'), of = esc(personaOf(x.of)?.name || 'בוט');
      if (x.verdict === 'pending') return `<div class="greview pend">${av(x.by, 20)}<span class="live-line"><i class="spin p"></i>🔍 ${by} בודק את התשובה של ${of}…</span></div>`;
      if (x.verdict === 'ok') return `<div class="greview ok">${av(x.by, 20)}<span><b>${by}</b> בדק את התשובה של ${of} ✓</span>${x.text ? `<span class="rv-t" dir="auto">${esc(x.text.replace(/\s+/g, ' ').slice(0, 160))}</span>` : ''}</div>`;
      if (x.verdict === 'failed') return `<div class="greview">${av(x.by, 20)}<span>${by} לא הצליח לבדוק את התשובה של ${of}</span></div>`;
      return `<div class="greview fix">${av(x.by, 20)}<div><div><b>${by}</b> 🔍 הערות לתשובה של ${of}<span class="tm">${fmtWhen(x.ts2 || x.ts)}</span></div><div class="md">${md(x.text || '')}</div></div></div>`;
    }
    const p = personaOf(x.personaId), long = (x.text || '').length > 1400;
    const body = x.status === 'error' && !x.text ? '<div class="st-label blocked">נתקל בשגיאה</div>'
      : long ? `<details class="more-d"><summary><div class="md">${md(x.text.slice(0, 900) + '…')}</div><span class="more">הצג הכל ›</span></summary><div class="md">${md(x.text)}</div></details>` : `<div class="md">${md(x.text || '')}</div>`;
    const acts = x.actions ? `<span class="acts-mini" title="${esc((x.tools || []).map(toolName).join(' · '))}">${[...new Set((x.tools || []).map(toolIcon))].join('')} ${x.actions} פעולות</span>` : '';
    const fb = x.kind === 'reply' && x.agentId && x.msgTs && x.text ? `<div class="msg-foot g-foot">${fbHTML(x.agentId, { ts: x.msgTs, feedback: x.feedback })}</div>` : '';
    return `<div class="post ${x.kind === 'post' ? 'gpost' : ''}"><div class="who">${av(x.personaId, 36)}</div><div class="body"><div class="nm" dir="auto">${esc(p?.name || 'בוט')}<span class="tm">${x.kind === 'post' ? '📣 עדכון · ' : ''}${fmtWhen(x.ts)}</span>${acts}</div>${body}${fb}</div></div>`;
  });
  // live: bots working right now in this group ("typing…") + approvals waiting inside the group
  const live = members.filter(a => a.status === 'running').map(a => { const p = personaOf(a.personaId), st = stateOfTask(a); return `<div class="post typing-row"><div class="who">${p ? personaAvatar(p, 36) : ''}</div><div class="body"><div class="nm">${esc(p?.name || 'בוט')}</div><span class="live-line ${st}"><i class="spin p"></i>${esc(actText(a) || 'מקליד…')}</span>${(a.queue || []).length ? `<span class="st-label">+${a.queue.length} בתור</span>` : ''}</div></div>`; }).join('');
  const pend = S.pending.filter(x => members.some(a => a.id === x.agentId)).map(pendingCardHTML).join('');
  return pageIntro('group', 'קבוצה = כמה בוטים שעובדים יחד על מטרה אחת. כותבים כאן כמו בקבוצת וואטסאפ; כדי לפנות לבוט מסוים כותבים @ והשם שלו. הבוטים מתייעצים זה עם זה ובודקים זה את זה.') + goal + rows.join('') + live + pend;
}
function renderChannel(id) {
  const ch = S.channels.find(c => c.id === id); if (!ch) return renderHome();
  S.view = 'channel'; S.channelView = id; S.current = null; S.personaView = null;
  const members = ch.members.map(personaOf).filter(Boolean);
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button>
      <div class="title" dir="auto" style="display:flex;flex-direction:column;line-height:1.3"><span><span style="color:var(--muted)">#</span> ${esc(ch.emoji ? ch.emoji + ' ' : '')}${esc(ch.name)}</span>${ch.goal ? `<span class="st-label" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">🎯 ${esc(ch.goal)}</span>` : ''}</div>
      <span class="members" title="${esc(members.map(p => p.name).join(', '))}">${members.map(p => personaAvatar(p, 26)).join('')}</span>
      <button class="chip" data-chreset title="הבוטים מתחילים שיחה נקייה — עם סיכום של מה שהיה, כך שלא שוכחים כלום">↺ שיחה חדשה</button><button class="chip" data-chedit>עריכה</button></div>
    <div class="scroll" id="chScroll"><div class="feed-ch" id="chFeed">${channelFeedHTML(ch)}</div></div>
    <div class="composer-wrap"><div class="mention-pop" id="mpop"></div><form class="composer" id="chForm"><div class="att-row" id="chAtt"></div><textarea id="chInput" rows="1" dir="auto" placeholder="משימה לקבוצה #${esc(ch.name)} — @ כדי לפנות לבוט מסוים, ‎@כולם לכולם"></textarea>
      <div class="c-row"><span class="st-label c-hint">${personaOf(ch.lead) ? `בלי @ — ${esc(personaOf(ch.lead).name)} (המוביל) יקח את זה` : 'בלי @ — הבוט המתאים בקבוצה יקח את זה'} · ${members.map(p => '@' + (p.handle || p.name)).join(' ')}</span><button type="button" class="icon-pick" id="attachBtn" title="צירוף קבצים">📎</button><input type="file" id="fileIn" multiple hidden><button class="send" id="chSend" type="submit" disabled>${ICON.send}</button></div></form></div>`;
  wireTop(); renderList();
  const sc = $('#chScroll'); sc.scrollTop = sc.scrollHeight;
  const ta = $('#chInput'), send = $('#chSend'), pop = $('#mpop'), ck = 'c:' + id;
  wireAttach($('#chForm'), ta, '#chAtt', ck);
  let opts = [], sel = 0;
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 220) + 'px'; send.disabled = !ta.value.trim() && !attList(ck).length; };
  const close = () => { pop.classList.remove('open'); opts = []; };
  const pick = k => { const o = opts[k]; if (!o) return; const pos = ta.selectionStart, before = ta.value.slice(0, pos).replace(/@[^\s@]*$/, '@' + o.tag + ' '); ta.value = before + ta.value.slice(pos); ta.selectionStart = ta.selectionEnd = before.length; close(); fit(); ta.focus(); };
  ta.addEventListener('input', () => {
    fit();
    const m = ta.value.slice(0, ta.selectionStart).match(/(^|\s)@([^\s@]*)$/);
    if (!m) return close();
    const q = m[2].toLowerCase();
    opts = [...members.map(p => ({ tag: p.handle || p.name, p })), { tag: 'כולם', p: null }].filter(o => !q || o.tag.toLowerCase().includes(q) || (o.p && o.p.name.toLowerCase().includes(q)));
    sel = 0;
    if (!opts.length) return close();
    pop.innerHTML = opts.map((o, k) => `<button type="button" class="${k === 0 ? 'hl' : ''}" data-k="${k}">${o.p ? personaAvatar(o.p, 24) : '👥'}<span dir="auto">${o.p ? esc(o.p.name) : 'כל הסוכנים בערוץ'}</span><span class="st-label" style="direction:ltr;margin-inline-start:auto">@${esc(o.tag)}</span></button>`).join('');
    pop.classList.add('open');
    pop.querySelectorAll('[data-k]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); pick(+b.dataset.k); }));
  });
  ta.addEventListener('keydown', e => {
    if (opts.length && pop.classList.contains('open')) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; pop.querySelectorAll('[data-k]').forEach((b, k) => b.classList.toggle('hl', k === sel)); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(sel); }
      if (e.key === 'Escape') return close();
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!send.disabled) $('#chForm').requestSubmit(); }
  });
  $('#chForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (uploading(ck)) return toast('רגע — הקבצים עוד עולים');
    const files = readyFiles(ck), text = ta.value.trim() || (files.length ? 'ראו את הקבצים המצורפים' : ''); if (!text) return;
    send.disabled = true; send.innerHTML = '<i class="spin" style="border-top-color:#000"></i>';
    try { const r = await api(`/api/channels/${ch.id}/post`, { method: 'POST', body: { text, files } }); ta.value = ''; S.attach[ck] = []; renderAtt('#chAtt', ck); fit(); r.agents.forEach(upsertSummary); renderChannelFeed(); }
    catch (er) { toast(er.message); }
    send.innerHTML = ICON.send; fit();
  });
  setTimeout(() => ta.focus(), 30);
  history.replaceState(null, '', '#ch-' + id);
}
let chRaf = 0;
function renderChannelFeed() {
  if (chRaf) return;
  chRaf = requestAnimationFrame(() => {
    chRaf = 0;
    const ch = S.channels.find(c => c.id === S.channelView), el = $('#chFeed');
    if (!ch || !el || S.view !== 'channel' || typingInPending('#chFeed .pcard')) return;
    const sc = $('#chScroll'), near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200;
    el.innerHTML = channelFeedHTML(ch);
    if (near) sc.scrollTop = sc.scrollHeight;
  });
}
let chEditing = null;
function openChannelEditor(ch) {
  chEditing = ch || null;
  if (!$('#chModal')) document.body.insertAdjacentHTML('beforeend', `<div class="modal-bg" id="chModal"><form class="modal" id="chEdForm" autocomplete="off" style="width:min(560px,100%)"><header><h2 id="chEdTitle"></h2><button type="button" class="icon-btn" data-close>✕</button></header><div class="body" id="chEdBody"></div><footer><button type="button" class="ghost danger" id="chDel">מחיקה</button><span class="sp"></span><button type="button" class="ghost" data-close>ביטול</button><button type="submit" class="primary">שמירה</button></footer></form></div>`);
  const m = $('#chModal');
  $('#chEdTitle').textContent = ch ? 'עריכת קבוצה' : 'קבוצה חדשה';
  $('#chDel').style.display = ch ? '' : 'none';
  $('#chEdBody').innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 10px">קבוצה = צוות בוטים סביב יעד אחד. כולם רואים את היעד ואת ההקשר, מעבירים משימות זה לזה, והתוצאות חוזרות לקבוצה. אתה מעורב רק בהחלטות.</div>
    <div class="form-grid" style="grid-template-columns:70px 1fr"><div class="field"><label>אייקון</label><input class="inp" id="chEmoji" value="${esc(ch?.emoji || '')}" placeholder="🎯" style="text-align:center"></div><div class="field"><label>שם הקבוצה</label><input class="inp" id="chName" dir="auto" value="${esc(ch?.name || '')}" placeholder="הורדת CPA בגוגל"></div>
    <div class="field span3"><label>🎯 היעד</label><textarea class="inp" id="chGoal" dir="auto" style="min-height:80px" placeholder="למשל: להוריד את ה-CPA של הקמפיין הראשי ב-Google Ads ב-20% עד סוף דצמבר, בלי לפגוע בנפח">${esc(ch?.goal || '')}</textarea></div>
    <div class="field span3"><label>מי בקבוצה</label><div class="checks">${S.personas.map(p => `<label><input type="checkbox" data-chm="${p.id}" ${ch?.members.includes(p.id) ? 'checked' : ''}> ${esc(pname(p))}</label>`).join('')}</div></div>
    <div class="field span3"><label>מוביל הקבוצה (לא חובה)</label><select class="inp" id="chLead"><option value="">— בלי מוביל: הבוט המתאים לוקח כל משימה —</option>${S.personas.map(p => `<option value="${p.id}" ${ch?.lead === p.id ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}</select><small>המוביל מקבל כל משימה שלא פונה למישהו ספציפי, מפרק אותה ומחלק לעמיתים.</small></div>
    <div class="field span3"><label class="chk-line"><input type="checkbox" id="chPeer" ${ch?.peerReview === false ? '' : 'checked'}> 🔍 ביקורת עמיתים</label><small>כל תשובה שבוט נותן לך בקבוצה נבדקת ע״י עמית. אם יש טעות או משהו חסר — הבוט מתקן ושולח תשובה משופרת. (בנוסף, בכל ספק הבוטים מתייעצים זה עם זה.)</small></div></div>`;
  m.classList.add('open');
  m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); };
  $('#chEdForm').onsubmit = async e => {
    e.preventDefault();
    const body = { name: $('#chName').value.trim(), emoji: $('#chEmoji').value.trim(), goal: $('#chGoal').value.trim(), lead: $('#chLead').value || null, peerReview: $('#chPeer').checked, members: [...document.querySelectorAll('[data-chm]:checked')].map(x => x.dataset.chm) };
    try { const r = chEditing ? await api('/api/channels/' + chEditing.id, { method: 'PATCH', body }) : await api('/api/channels', { method: 'POST', body }); m.classList.remove('open'); const k = S.channels.findIndex(c => c.id === r.channel.id); if (k >= 0) S.channels[k] = r.channel; else S.channels.push(r.channel); renderChannel(r.channel.id); }
    catch (er) { toast(er.message); }
  };
  $('#chDel').onclick = async () => { if (chEditing && confirm(`למחוק את #${chEditing.name}? המשימות עצמן נשארות אצל הסוכנים.`)) { try { await api('/api/channels/' + chEditing.id, { method: 'DELETE' }); m.classList.remove('open'); S.channels = S.channels.filter(c => c.id !== chEditing.id); renderHome(); } catch (er) { toast(er.message); } } };
}

/* ---------------- Teach a Workflow ---------------- */
function openTeach(personaId) {
  if (!$('#teachModal')) document.body.insertAdjacentHTML('beforeend', `<div class="modal-bg" id="teachModal"><form class="modal" id="teachForm" autocomplete="off" style="width:min(560px,100%)"><header><h2>🎓 למד בוט תהליך בהדגמה</h2><button type="button" class="icon-btn" data-close>✕</button></header><div class="body" id="teachBody"></div><footer><span class="sp"></span><button type="button" class="ghost" data-close>ביטול</button><button type="submit" class="primary">התחל לימוד</button></footer></form></div>`);
  const m = $('#teachModal');
  $('#teachBody').innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 12px">במקום לכתוב הוראות ארוכות — תבצע את המשימה פעם אחת בכרום, והבוט יצפה, יבין את הצעדים וישמור אותם כמיומנות (ואם תרצה — כשגרה קבועה).</div>
    <div class="form-grid" style="grid-template-columns:1fr">
      <div class="field"><label>איזה בוט לומד</label><select class="inp" id="tPersona">${S.personas.map(p => `<option value="${p.id}" ${p.id === personaId ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}<option value="" ${!personaId ? 'selected' : ''}>🤖 בוט כללי</option></select></div>
      <div class="field"><label>מה התהליך?</label><input class="inp" id="tGoal" dir="auto" placeholder="למשל: הוצאת דוח ביצועים שבועי מ-Google Ads"></div>
      <div class="field"><label>מאיפה מתחילים (כתובת, לא חובה)</label><input class="inp ltr" id="tUrl" placeholder="https://ads.google.com"></div>
    </div>`;
  m.classList.add('open'); setTimeout(() => $('#tGoal').focus(), 30);
  m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) m.classList.remove('open'); };
  $('#teachForm').onsubmit = async e => {
    e.preventDefault();
    try { const { agent } = await api('/api/teach', { method: 'POST', body: { personaId: $('#tPersona').value || null, goal: $('#tGoal').value.trim(), url: $('#tUrl').value.trim() } }); m.classList.remove('open'); upsertSummary(agent); openAgent(agent.id, agent); toast('הבוט פותח טאב בכרום — בעוד רגע תעבור אליו ותתחיל'); }
    catch (er) { toast(er.message); }
  };
}

/* ---------------- settings & connect apps ---------------- */
function renderSettingsPage(focus) {
  S.view = 'settings'; S.current = null; S.personaView = null; S.channelView = null;
  const c = S.caps || {}, st = S.settings.slack?.state?.status || 'off';
  const lbl = { connected: 'מחובר', 'needs-auth': 'דורש התחברות', pending: 'מתחבר…', failed: 'נכשל' };
  const mcp = (c.mcp || []).slice().sort((x, y) => (x.status !== 'connected') - (y.status !== 'connected') || x.name.localeCompare(y.name));
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page">
    <div class="page-head"><h2>⚙️ הגדרות</h2></div>
    <div class="hint-line" style="text-align:start;margin:-6px 0 16px">רוב האנשים לא צריכים לשנות כאן כלום. הדברים החשובים למעלה, השאר תחת "מתקדמות".</div>
    <div class="set-grid" style="margin-bottom:18px">
      <button class="set-card" data-set="approvals"><b>✋ אישורים והרשאות</b><span>אילו פעולות עוצרות לאישור שלך — שליחות, פקודות מסוכנות, שינוי קבצים</span></button>
      <button class="set-card" data-set="learning"><b>🧠 למידה אוטומטית</b><span>${S.settings.learning !== false ? 'פעיל — הבוטים לומדים מתיקונים שלך, מעריכות בכרטיסי אישור ומכל משימה מורכבת שהצליחה (פלייבוקים)' : 'כבוי — לומדים רק מ‑👎 ומהסיכום השבועי'}</span></button>
      <button class="set-card" data-set="proactive"><b>💡 הצעות יזומות</b><span>${S.settings.proactive?.enabled ? `פעיל — כל בוקר (א׳–ה׳) ב‑${S.settings.proactive.time} הצוות סורק מיילים, יומן וסלאק ומציע מה לקחת ממך` : 'כבוי — לחץ להפעלה'}</span></button>
      <button class="set-card" data-set="streport"><b>📨 דיווח ל‑Claude בסלאק</b><span>${(S.stasks?.conf || {}).report !== false ? 'פעיל — כשבוט מסיים משימה מהצ׳ק ליסט, Agent Hub כותב ל‑Claude ב‑DM שלכם מה נעשה, כדי שיעדכן את הצ׳ק ליסט והבריף' : 'כבוי — Claude לא מקבל עדכונים מהאפליקציה'}</span></button>
      <button class="set-card" data-set="stasks"><b>📋 משימות מסלאק</b><span>${(S.stasks?.conf || {}).enabled === false ? 'כבוי — לחץ להפעלה' : `פעיל — הצ׳ק ליסט של Claude מסלאק מופיע בבית${(S.stasks?.conf || {}).notify !== false ? ', ותשובות הבוטים נשלחות אליך לסלאק' : ''}`}</span></button>
      <button class="set-card" data-set="design"><b>🎨 עיצוב ומראה</b><span>סגנון הפנים של הבוטים, צבעים, רקע, גופן וגודל טקסט</span></button><button class="set-card" data-set="easy"><b>🔍 קריאה נוחה</b><span>${document.body.classList.contains('easy') ? 'פעיל — טקסט וכפתורים גדולים יותר' : 'כבוי — לחץ להגדלת הטקסט והכפתורים'}</span></button><button class="set-card" data-set="guide"><b>📖 המדריך למתחילים</b><span>להציג שוב את ההסבר הקצר ואת בדיקת החיבורים</span></button>
    </div>
    <details class="adv-sec"><summary>⚙️ הגדרות מתקדמות — מודלים, עומס, סלאק, כספת ועוד</summary><div class="set-grid" style="margin:12px 0 8px">
      <button class="set-card" data-set="smart"><b>🎚️ מודל לפי משימה</b><span>${S.settings.smartModel !== false ? 'פעיל — משימה פשוטה רצה על Sonnet (מהיר וחסכוני), מורכבת על Opus' : 'כבוי — כל בוט רץ תמיד על המודל שלו'}</span></button>
      <button class="set-card" data-set="watchdog"><b>⏱ שומר</b><span>${S.settings.watchdog ? `עוצר בוט שנתקע בלולאה או עובד מעל ${S.settings.watchdog} דק׳, ומבקש ממנו לסכם עם מה שיש` : 'כבוי — בוטים רצים כמה שצריך'}</span></button>
      <button class="set-card" data-set="reflect"><b>🪞 סיכום שבועי</b><span>${S.settings.reflect?.enabled !== false ? `פעיל — ביום ${['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][S.settings.reflect?.day ?? 4]} ב‑${S.settings.reflect?.time || '16:00'} כל בוט לומד מהשבוע ומסדר את הזיכרון שלו` : 'כבוי'}</span></button>
      <button class="set-card" data-set="vault"><b>🔐 כספת</b><span>${S.vault.length} פריטים · מפתחות וסיסמאות מוצפנים ב‑Keychain</span></button>
      <button class="set-card" data-set="skills"><b>💡 מיומנויות</b><span>${(c.skills || []).length} מיומנויות · כולל מה שלימדת את הסוכנים</span></button>
      <button class="set-card" data-set="slack"><b>💬 סלאק</b><span>${st === 'connected' ? 'מחובר — אפשר להפעיל סוכנים מסלאק' : 'לא מחובר — הפעלת סוכנים מסלאק'}</span></button>
      <button class="set-card" data-set="awake"><b>☕ להשאיר את המק ער</b><span>${{ off: 'כבוי — המק עלול להירדם ולפספס שגרות', routines: 'לקראת שגרות ובזמן האזנה לאירועים (בחשמל)', always: 'תמיד, כל עוד האפליקציה פתוחה' }[S.settings.keepAwake || 'routines']}</span></button>
      <button class="set-card" data-set="brief"><b>☀️ סיכום בוקר</b><span>${(S.settings.brief || {}).enabled !== false ? `כל בוקר (א׳–ה׳) ב‑${esc((S.settings.brief || {}).time || '08:00')}: הודעה אחת בסלאק עם מה הצוות עשה, מה רץ ומה מחכה לך · לחץ לשנות שעה / לכבות` : 'כבוי — לחץ להפעלה'}</span></button><button class="set-card" data-set="briefnow"><b>☀️ שלח סיכום עכשיו</b><span>${S.settings.lastBriefAt ? 'אחרון: ' + fmtWhen(S.settings.lastBriefAt) : 'עוד לא נשלח'}</span></button><button class="set-card" data-set="threads"><b>🧵 שיחה אחת + threads</b><span>${S.settings.threads !== false ? 'פעיל — כל בוט מנהל שיחה אחת ארוכה, וכל משימה נפתחת ב‑thread משלה ורצה במקביל' : 'כבוי — הבוט עושה כל משימה בעצמו בתוך השיחה'}</span></button><button class="set-card" data-set="parallel"><b>🧠 עבודה במקביל</b><span>${S.settings.parallelAuto !== false ? `אוטומטי — כמה שהמחשב מחזיק (עד ${S.settings.parallelCeil || 6} בוטים, עכשיו ${S.settings.parallelNow || ''}). כשהזיכרון או המעבד עמוסים, חדשים מחכים רגע` : `קבוע — עד ${S.settings.maxParallel || 3} בוטים במקביל, השאר בתור`}${S.settings.memPressure >= 2 ? ' · ⚠️ הזיכרון לחוץ עכשיו' : ''}</span></button>
      <button class="set-card" data-set="resume"><b>↻ המשך אוטומטי</b><span>${S.settings.autoResume !== false ? 'פעיל — משימה שנקטעה (סגירה, עדכון, קריסה) ממשיכה לבד בהפעלה הבאה' : 'כבוי — משימה שנקטעה נשארת עצורה'}</span></button>
      ${S.settings.isApp ? `<button class="set-card" data-set="login"><b>⏻ הפעלה עם המחשב</b><span>${S.settings.launchAtLogin ? 'פעיל' : 'כבוי'} — כדי שהשגרות ירוצו גם אחרי הפעלה מחדש</span></button>` : ''}
    </div></details>
    <div class="sec-h" id="connectSec"><b>🔌 חיבורים</b><span>${mcp.filter(x => x.status === 'connected').length} מחוברים מתוך ${mcp.length}</span><span style="flex:1"></span><button class="mini" data-set="refresh">רענון</button><a class="mini" href="https://claude.ai/settings/connectors" target="_blank" style="text-decoration:none">+ חבר אפליקציה ב‑claude.ai</a></div>
    <div class="hint-line" style="text-align:start;margin:0 0 10px">החיבורים מגיעים מחשבון ה‑Claude שלך וזמינים לכל הסוכנים. חיבור חדש מוסיפים ב‑claude.ai, ואז לוחצים רענון.</div>
    ${keyConnHTML()}
    <details class="adv-sec"><summary>כל החיבורים (${mcp.length})</summary><div class="files" style="margin-top:10px">
      <div class="cap"><div class="n">🌐 Claude in Chrome</div><span class="pill connected">מותקן בכרום</span></div>
      <div class="cap"><div class="n">💬 Slack bot (Agent Hub)</div><span class="pill ${st === 'connected' ? 'connected' : 'pending'}">${st === 'connected' ? 'מחובר' : 'לא מחובר'}</span></div>
      ${mcp.map(x => `<div class="cap"><div class="n">${esc(x.name.replace(/^claude\.ai /, ''))}</div>${x.status === 'needs-auth' ? '<a class="use" href="https://claude.ai/settings/connectors" target="_blank" style="text-decoration:none">התחבר</a>' : ''}<span class="pill ${esc(x.status)}" style="margin-inline-start:${x.status === 'needs-auth' ? '8px' : 'auto'}">${lbl[x.status] || esc(x.status)}</span></div>`).join('')}
    </div></details></div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#settings');
  $('#main').querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', async () => {
    const k = b.dataset.set;
    if (k === 'approvals' || k === 'vault') { vaultTab = k === 'approvals' ? 'approvals' : 'vault'; $('#vaultTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.t === vaultTab)); $('#vaultModal').classList.add('open'); renderVault(); }
    if (k === 'skills') openCaps(false);
    if (k === 'slack') { $('#slackModal').classList.add('open'); renderSlack(); }
    if (k === 'login') $('#loginBtn').click();
    if (k === 'awake') { const order = ['routines', 'always', 'off'], cur = S.settings.keepAwake || 'routines', next = order[(order.indexOf(cur) + 1) % 3]; try { const r = await api('/api/settings', { method: 'POST', body: { keepAwake: next } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'brief') { const c = S.settings.brief || {}, seq = ['08:00', '07:30', '09:00', 'off'], cur = c.enabled === false ? 'off' : c.time || '08:00', nx = seq[(seq.indexOf(cur) + 1) % seq.length]; try { const r = await api('/api/settings', { method: 'POST', body: { brief: nx === 'off' ? { enabled: false } : { enabled: true, time: nx } } }); S.settings = r.settings; renderSettingsPage(); toast(nx === 'off' ? 'סיכום הבוקר כבוי' : `☀️ סיכום בוקר ב‑${nx}`); } catch (er) { toast(er.message); } }
    if (k === 'briefnow') { try { const r = await api('/api/brief', { method: 'POST' }); upsertSummary(r.agent); toast('☀️ ראש המטה כותב את הסיכום — יגיע לסלאק בעוד דקה'); openAgent(r.agent.id); } catch (er) { toast(er.message); } }
    if (k === 'threads') { const on = S.settings.threads === false; try { const r = await api('/api/settings', { method: 'POST', body: { threads: on } }); S.settings = r.settings; renderSettingsPage(); toast(on ? '🧵 threads פעילים' : 'threads כבויים'); } catch (er) { toast(er.message); } }
    if (k === 'parallel') { const order = ['auto', 2, 3, 5], cur = S.settings.parallelAuto !== false ? 'auto' : S.settings.maxParallel || 3, next = order[(order.indexOf(cur) + 1) % order.length] || 'auto'; try { const r = await api('/api/settings', { method: 'POST', body: { maxParallel: next } }); S.settings = r.settings; renderSettingsPage(); toast(next === 'auto' ? 'אוטומטי — כמה שהמחשב מחזיק' : `קבוע: עד ${next} בוטים במקביל`); } catch (er) { toast(er.message); } }
    if (k === 'proactive') { const cur = S.settings.proactive || {}; let time = cur.time; if (!cur.enabled) { time = prompt('באיזו שעה לסרוק כל בוקר? (HH:MM)', cur.time || '08:10'); if (time === null) return; } try { const r = await api('/api/settings', { method: 'POST', body: { proactive: { enabled: !cur.enabled, time: (time || '').trim() } } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'streport') { const c = S.stasks?.conf || {}, on = c.report === false; try { const r = await api('/api/settings', { method: 'POST', body: { slackTasks: { report: on } } }); S.settings = r.settings; S.stasks = { ...S.stasks, conf: { ...c, report: on } }; renderSettingsPage(); toast(on ? '📨 Claude יקבל עדכון על כל משימה שבוט מסיים' : 'דיווח ל‑Claude כבוי'); } catch (er) { toast(er.message); } }
    if (k === 'stasks') { const c = S.stasks?.conf || {}; const opt = c.enabled === false ? { enabled: true, notify: true } : c.notify !== false ? { notify: false } : { enabled: false }; try { const r = await api('/api/settings', { method: 'POST', body: { slackTasks: opt } }); S.settings = r.settings; S.stasks = { ...S.stasks, conf: { ...c, ...opt } }; renderSettingsPage(); toast(opt.enabled === false ? 'משימות מסלאק כבויות' : opt.notify === false ? 'המשימות מופיעות בבית, בלי הודעה לסלאק' : 'פעיל + הודעה לסלאק כשבוט מסיים'); } catch (er) { toast(er.message); } }
    if (k === 'learning') { try { const r = await api('/api/settings', { method: 'POST', body: { learning: S.settings.learning === false } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'guide') return openOnboarding(0);
    if (k === 'design') return renderDesign();
    if (k === 'easy') { try { localStorage.setItem('easy', document.body.classList.contains('easy') ? '0' : '1'); } catch {} applyEasy(); return renderSettingsPage(); }
    if (k === 'smart') { try { const r = await api('/api/settings', { method: 'POST', body: { smartModel: S.settings.smartModel === false } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'watchdog') { const order = [20, 30, 45, 0, 10], cur = S.settings.watchdog ?? 20, next = order[(order.indexOf(cur) + 1) % order.length]; try { const r = await api('/api/settings', { method: 'POST', body: { watchdog: next } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'reflect') { try { const r = await api('/api/settings', { method: 'POST', body: { reflect: { enabled: S.settings.reflect?.enabled === false } } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'resume') { try { const r = await api('/api/settings', { method: 'POST', body: { autoResume: S.settings.autoResume === false } }); S.settings = r.settings; renderSettingsPage(); } catch (er) { toast(er.message); } }
    if (k === 'refresh') { b.innerHTML = '<i class="spin"></i>'; await openCaps(true); $('#capsModal').classList.remove('open'); renderSettingsPage(); }
  }));
  if (focus === 'connect') setTimeout(() => $('#connectSec')?.scrollIntoView({ behavior: 'smooth' }), 50);
}

/* ---------------- design page (v1.32): face style, colors, background, font, size ---------------- */
const FACE_STYLES = [['classic', 'קלאסי', 'הפנים המוכרות — עגולות ומצוירות'], ['anime', 'אנימה', 'עיניים גדולות ונוצצות, פוני ולחיים סמוקות'], ['toon', 'מצויר', 'קו מתאר עבה, עיניים בולטות ואף עגול'], ['robot', 'רובוט', 'מסך זוהר, אנטנה ואוזניות']];
const THEMES = [['night', 'לילה', '#0A0A0C', '#18181C'], ['navy', 'חצות כחול', '#060a13', '#131e34'], ['plum', 'שזיף', '#0c0710', '#21152a'], ['forest', 'יער', '#050f0b', '#13261e'], ['light', 'בהיר', '#f4f4f7', '#ffffff']];
const ACCENTS = ['#8B5CF6', '#3B82F6', '#06B6D4', '#10B981', '#84CC16', '#F59E0B', '#F97316', '#EF4444', '#EC4899', '#A855F7'];
const WALLS = [['none', 'חלק'], ['dots', 'נקודות'], ['grid', 'משבצות'], ['glow', 'זוהר צבעוני']];
const FONT_OPTS = [['heebo', 'Heebo'], ['rubik', 'Rubik'], ['assistant', 'Assistant'], ['varela', 'Varela Round']];
const SIZES = [['s', 'קטן', 13], ['m', 'רגיל', 15], ['l', 'גדול', 17], ['xl', 'ענק', 19]];
const FACE_COLORS = [['auto', 'צבעוני'], ['pastel', 'פסטל'], ['vivid', 'עז'], ['mono', 'בצבע הראשי']];
async function setUI(patch) {
  try { const r = await api('/api/settings', { method: 'POST', body: { ui: patch } }); S.settings = r.settings; applyUI(); const sc = $('#main .scroll')?.scrollTop; renderDesign(); const n = $('#main .scroll'); if (n && sc) n.scrollTop = sc; renderList(); } catch (er) { toast(er.message); }
}
function renderDesign() {
  S.view = 'design'; S.current = null; S.personaView = null; S.channelView = null;
  const u = uiConf(), bots = S.personas.slice(0, 4);
  const sample = bots.length ? bots : [{ id: 'demo1', name: 'בוט', emoji: '🤖' }, { id: 'demo2b', name: 'בוט', emoji: '✨' }, { id: 'demo3c', name: 'בוט', emoji: '📊' }];
  const facesIn = (face, states) => { S.uiPreview = { face }; const h = sample.slice(0, 3).map((p, i) => avatarHTML(p, states[i % states.length], 54)).join(''); S.uiPreview = null; return h; };
  const opt = (k, v, on, inner, extra = '') => `<button class="ds-opt${on ? ' on' : ''}" data-ui="${k}" data-v="${v}" ${extra}>${inner}</button>`;
  const p0 = sample[0];
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page ds-page">
    <div class="page-head"><h2>🎨 עיצוב ומראה</h2><button class="ghost" data-ui-reset>↺ חזרה לברירת המחדל</button></div>
    ${pageIntro('design', 'כאן מתאימים את האפליקציה לטעם שלך: איך הבוטים נראים, הצבעים, הרקע והגופן. כל שינוי נשמר מיד ורואים אותו בכל המסכים.')}
    <div class="ds-preview">
      <div class="ds-pv-faces">${['idle', 'working', 'done', 'waiting'].map(st => avatarHTML(p0, st, 64)).join('')}</div>
      <div class="ds-pv-chat"><div class="msg user"><div><div class="bubble" dir="auto">תכין לי סיכום של השבוע 🙏</div></div></div>
        <div class="ds-pv-bot">${avatarHTML(p0, 'idle', 30)}<div class="bub" dir="auto">בטח! הנה מה שקרה השבוע — 3 דברים חשובים.</div></div>
        <div class="ds-pv-acts"><button class="primary">כפתור ראשי</button><span class="live-line"><i class="spin p"></i>עובד על זה…</span></div></div>
    </div>

    <div class="ds-sec"><h3>🧭 תצוגה</h3><div class="ds-row">${opt('simple', 'on', u.simple !== 'off', '💬 פשוטה — כמו וואטסאפ: רשימת צ׳אטים ושיחה נקייה')}${opt('simple', 'off', u.simple === 'off', '🛠 מתקדמת — פנים גדולות, כל הפרטים הטכניים והתפריטים')}</div></div>
    <div class="ds-sec"><h3>😊 סגנון הפנים של הבוטים</h3><div class="ds-grid four">${FACE_STYLES.map(([k, n, d]) => opt('face', k, u.face === k, `<div class="ds-faces">${facesIn(k, ['idle', 'done', 'working'])}</div><b>${n}</b><small>${d}</small>`)).join('')}</div></div>

    <div class="ds-sec"><h3>🌗 ערכת צבעים</h3><div class="ds-grid five">${THEMES.map(([k, n, bg, sf]) => opt('theme', k, u.theme === k, `<span class="ds-theme" style="background:${bg}"><i style="background:${sf}"></i><i style="background:${sf};width:40%"></i><em style="background:${u.accent || '#8B5CF6'}"></em></span><b>${n}</b>`)).join('')}</div></div>

    <div class="ds-sec"><h3>🎯 צבע ראשי</h3><div class="ds-sw">${ACCENTS.map(c => `<button class="ds-swatch${(u.accent || '#8B5CF6').toLowerCase() === c.toLowerCase() ? ' on' : ''}" data-ui="accent" data-v="${c}" style="background:${c}" title="${c}"></button>`).join('')}<label class="ds-custom" title="צבע אחר">🎨<input type="color" id="dsAccent" value="${u.accent || '#8B5CF6'}"></label></div>
      <div class="ds-row"><span>איפה עוד הצבע מופיע:</span>${opt('buttons', u.buttons === 'accent' ? 'mono' : 'accent', u.buttons === 'accent', `${u.buttons === 'accent' ? '✓ ' : ''}בכפתורים`)}${opt('bubble', u.bubble === 'accent' ? 'gray' : 'accent', u.bubble === 'accent', `${u.bubble === 'accent' ? '✓ ' : ''}בהודעות שלי`)}</div></div>

    <div class="ds-sec"><h3>🧑‍🎨 צבעי הפנים</h3><div class="ds-row">${FACE_COLORS.map(([k, n]) => opt('faceColors', k, u.faceColors === k, n)).join('')}</div>
      ${S.personas.length ? `<div class="ds-bots">${S.personas.map(p => `<label class="ds-bot" title="צבע משלו ל${esc(p.name)}">${avatarHTML(p, 'idle', 34)}<span dir="auto">${esc(p.name)}</span><input type="color" data-bot-color="${p.id}" value="${p.color || hslHex(hueOf(p.id), 52, 64)}">${p.color ? `<button class="mini" data-bot-color-reset="${p.id}" title="חזרה לצבע האוטומטי">↺</button>` : ''}</label>`).join('')}</div><div class="st-label" style="margin-top:6px">לחץ על עיגול הצבע ליד בוט כדי לתת לו צבע משלו.</div>` : ''}</div>

    <div class="ds-sec"><h3>🖼️ רקע לשיחות</h3><div class="ds-grid four">${WALLS.map(([k, n]) => opt('wall', k, u.wall === k, `<span class="ds-wall w-${k}"></span><b>${n}</b>`)).join('')}</div></div>

    <div class="ds-sec"><h3>🔤 גופן</h3><div class="ds-grid four">${FONT_OPTS.map(([k, n]) => opt('font', k, u.font === k, `<span class="ds-font" style="font-family:'${n}',var(--font)">שלום, אני הבוט שלך</span><small>${n}</small>`)).join('')}</div></div>

    <div class="ds-sec"><h3>🔍 גודל טקסט</h3><div class="ds-row">${SIZES.map(([k, n, px]) => opt('size', k, u.size === k, `<span style="font-size:${px}px">א</span> ${n}`)).join('')}</div></div>

    <div class="ds-sec"><h3>✨ תנועה ואנימציות</h3><div class="ds-row">${opt('motion', 'on', u.motion !== 'off', 'פעיל — פנים חיות ותזוזות')}${opt('motion', 'off', u.motion === 'off', 'כבוי — מסך רגוע')}</div></div>
  </div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#design');
  for (const k of ['rubik', 'assistant', 'varela']) if (!document.getElementById('font-' + k)) { const l = document.createElement('link'); l.id = 'font-' + k; l.rel = 'stylesheet'; l.href = `https://fonts.googleapis.com/css2?family=${FONTS[k][1]}&display=swap`; document.head.appendChild(l); }
  const ac = $('#dsAccent'); ac?.addEventListener('input', () => { S.uiPreview = { accent: ac.value }; applyUI(); }); ac?.addEventListener('change', () => { S.uiPreview = null; setUI({ accent: ac.value }); });
  $('#main').querySelectorAll('[data-bot-color]').forEach(inp => inp.addEventListener('change', async () => { try { const r = await api('/api/personas/' + inp.dataset.botColor, { method: 'PATCH', body: { color: inp.value } }); const i = S.personas.findIndex(x => x.id === r.persona.id); if (i >= 0) S.personas[i] = r.persona; renderDesign(); } catch (er) { toast(er.message); } }));
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-ui]'); if (b && S.view === 'design') return setUI({ [b.dataset.ui]: b.dataset.v });
  if (e.target.closest?.('[data-ui-reset]')) return setUI({ ...UI_DEF });
  const rs = e.target.closest?.('[data-bot-color-reset]'); if (rs) { e.preventDefault(); try { const r = await api('/api/personas/' + rs.dataset.botColorReset, { method: 'PATCH', body: { color: '' } }); const i = S.personas.findIndex(x => x.id === r.persona.id); if (i >= 0) S.personas[i] = r.persona; renderDesign(); } catch (er) { toast(er.message); } }
});

/* ---------------- memory & goals center ---------------- */
async function renderMemory() {
  S.view = 'memory'; S.current = null; S.personaView = null; S.channelView = null;
  const tab = S.memTab || 'about';
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page">
    <div class="page-head"><h2>🧠 זיכרון ויעדים</h2></div>
    ${pageIntro('memory', 'מה הבוטים יודעים: עליך (העדפות, איך אתה אוהב לעבוד), עובדות שהצוות אימת, ומה כל בוט למד. אפשר לתקן או למחוק כל דבר — הם יקראו את זה מהמשימה הבאה.')}
    <div class="seg" style="margin-bottom:18px"><button data-mem-tab="about" class="${tab === 'about' ? 'on' : ''}">👤 עליי</button><button data-mem-tab="facts" class="${tab === 'facts' ? 'on' : ''}">📌 עובדות הצוות</button><button data-mem-tab="bots" class="${tab === 'bots' ? 'on' : ''}">🤖 מה כל בוט זוכר</button><button data-mem-tab="goals" class="${tab === 'goals' ? 'on' : ''}">🎯 יעדים</button></div>
    <div id="memBody"><div class="empty"><i class="spin"></i></div></div></div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#memory');
  if (tab === 'goals') return renderGoals();
  try { S.memory = await api('/api/memory'); } catch (er) { return toast(er.message); }
  if (S.view !== 'memory') return;
  const m = S.memory, el = $('#memBody');
  if (tab === 'about') {
    el.innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 10px">הפרופיל המשותף — כל הבוטים קוראים אותו בתחילת כל משימה ומעדכנים אותו כשהם לומדים עליך משהו חדש (ראש המטה מתחזק אותו). ${m.aboutMtime ? 'עודכן ' + fmtWhen(m.aboutMtime) : ''}</div>
      <textarea class="inp mem-ta" data-mem-text="about" dir="auto">${esc(m.about)}</textarea>
      <div class="acts" style="margin-top:10px"><button class="primary" data-mem-save="about">שמור</button><button class="ghost" data-file="${esc(m.aboutPath)}" title="${esc(m.aboutPath)}">פתח בעורך</button></div>`;
  } else if (tab === 'facts') {
    el.innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 10px">עובדות שהצוות בדק ואימת — מזהים, לינקים, שמות שדות, איך דברים בנויים. כל הבוטים רואים אותן בכל משימה (במקום לחפש מחדש), ומוסיפים שורה כשהם מאמתים משהו חדש. ${m.factsMtime ? 'עודכן ' + fmtWhen(m.factsMtime) : ''}</div>
      <textarea class="inp mem-ta" data-mem-text="facts" dir="auto" style="min-height:320px">${esc(m.facts || '')}</textarea>
      <div class="acts" style="margin-top:10px"><button class="primary" data-mem-save="facts">שמור</button><button class="ghost" data-file="${esc(m.factsPath)}" title="${esc(m.factsPath)}">פתח בעורך</button></div>`;
  } else {
    el.innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 10px">כל בוט רושם לעצמו מה שלמד: מזהי חשבונות, החלטות, העדפות, תקלות חוזרות. אפשר לתקן, למחוק או להוסיף — הוא יקרא את זה במשימה הבאה.</div>
      ${m.bots.map(b => { const p = personaOf(b.personaId); if (!p) return ''; return `<details class="mem-bot" ${S.memOpen === p.id ? 'open' : ''}><summary>${personaAvatar(p, 28)}<b dir="auto">${esc(p.name)}</b><span class="st-label">${b.notes ? `${b.notes.split('\n').filter(l => l.trim()).length} שורות · ${fmtWhen(b.mtime)}` : 'עוד ריק'}${(b.playbooks || []).length ? ` · 📘 ${b.playbooks.length}` : ''}${(b.diary || []).length ? ` · 🗒️ ${b.diary.length}` : ''}</span></summary>
        <textarea class="inp mem-ta" data-mem-text="${p.id}" dir="auto" style="min-height:220px" placeholder="עוד אין זיכרון — הבוט יכתוב כאן מה שהוא לומד">${esc(b.notes)}</textarea>
        <div class="acts" style="margin-top:8px"><button class="primary" data-mem-save="${p.id}">שמור</button></div>
        ${(b.playbooks || []).length ? `<div class="pb-list"><div class="st-label" style="margin:12px 0 6px">📘 פלייבוקים — איך הוא עשה דברים בעבר (נכתבים לבד אחרי משימה מורכבת שהצליחה)</div>${b.playbooks.map(x => `<button class="trow" data-file="${esc(x.path)}" title="${esc(x.path)}"><span>📘</span><span class="tt" dir="auto">${esc(x.title)}${x.when ? ` <span class="st-label">— ${esc(x.when)}</span>` : ''}</span><span class="tm">${fmtWhen(x.mtime)}</span></button>`).join('')}</div>` : ''}${diaryHTML(b.diary)}</details>`; }).join('')}`;
    el.querySelectorAll('details.mem-bot').forEach(d => d.addEventListener('toggle', () => { if (d.open) S.memOpen = d.querySelector('[data-mem-text]').dataset.memText; }));
  }
}
function sparkSVG(vals, target, w = 220, h = 46) {
  if (!vals?.length) return '';
  const ys = vals.map(v => v.v).concat(target != null ? [target] : []), mn = Math.min(...ys), mx = Math.max(...ys), r = mx - mn || 1;
  const X = i => vals.length === 1 ? w / 2 : 4 + i * (w - 8) / (vals.length - 1), Y = v => h - 6 - (v - mn) / r * (h - 12);
  const pts = vals.map((v, i) => `${X(i).toFixed(1)},${Y(v.v).toFixed(1)}`).join(' ');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${target != null ? `<line x1="0" x2="${w}" y1="${Y(target)}" y2="${Y(target)}" class="tgt"/>` : ''}<polyline points="${pts}" class="ln"/>${vals.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v.v)}" r="${i === vals.length - 1 ? 3.5 : 2}" class="pt"><title>${new Date(v.ts).toLocaleDateString('he-IL')}: ${v.v}${v.note ? ' — ' + v.note : ''}</title></circle>`).join('')}</svg>`;
}
function goalMetricHTML(g) {
  if (!g.metric?.how) return '';
  const v = g.values || [], last = v.at(-1), prev = v.at(-2), m = g.metric;
  const good = last && prev ? (m.dir === 'up' ? last.v >= prev.v : last.v <= prev.v) : null;
  const toT = last && m.target != null ? Math.abs(last.v - m.target) : null;
  return `<div class="g-metric"><div class="gm-n">${last ? `<b>${esc(String(last.v))}${m.unit ? ' ' + esc(m.unit) : ''}</b>${prev ? `<span class="${good ? 'up' : 'down'}">${good ? '▲' : '▼'} מ‑${esc(String(prev.v))}</span>` : ''}${m.target != null ? `<span class="st-label">יעד ${esc(String(m.target))}${toT != null ? ` · נשארו ${+toT.toFixed(2)}` : ''}</span>` : ''}` : `<span class="st-label">${g.measureError ? '⚠️ ' + esc(g.measureError) : 'עוד לא נמדד — נמדד כל בוקר ב‑07:30'}</span>`}<button class="mini ghost" data-goal-measure="${g.id}">מדוד עכשיו</button></div>${sparkSVG(v.slice(-30), m.target)}<div class="st-label" dir="auto">📈 ${esc(m.how)}${last?.note ? ' · ' + esc(last.note) : ''}</div></div>`;
}
function renderGoals() {
  const el = $('#memBody'); if (!el) return;
  const act = S.goals.filter(g => g.status !== 'done'), done = S.goals.filter(g => g.status === 'done');
  const chGoals = S.channels.filter(c => c.goal);
  const goalCard = g => `<div class="goal ${g.status === 'done' ? 'done' : ''}"><div class="g-h"><button class="g-check" data-goal-done="${g.id}" title="${g.status === 'done' ? 'החזר לפעיל' : 'סמן כהושג'}">${g.status === 'done' ? '✓' : ''}</button><b dir="auto">${esc(g.text)}</b>${g.due ? `<span class="st-label">עד ${esc(g.due)}</span>` : ''}<span class="g-who">${(g.personaIds || []).length ? g.personaIds.map(id => personaOf(id)).filter(Boolean).map(p => personaAvatar(p, 22)).join('') : '<span class="st-label">כל הבוטים</span>'}</span><button class="mini" data-goal-del="${g.id}">✕</button></div>${goalMetricHTML(g)}
    ${(g.progress || []).length ? `<div class="g-prog">${g.progress.slice(-5).reverse().map(x => `<div><span class="st-label">${fmtWhen(x.ts)}${personaOf(x.by) ? ' · ' + esc(personaOf(x.by).name) : x.by === null ? ' · אתה' : ''}</span> <span dir="auto">${esc(x.note)}</span></div>`).join('')}</div>` : '<div class="st-label" style="margin:6px 34px 0">עוד אין התקדמות — הבוטים יעדכנו כאן כשמשהו זז.</div>'}</div>`;
  el.innerHTML = `<div class="hint-line" style="text-align:start;margin:0 0 12px">יעדים שהבוטים מחזיקים בראש: הם רואים אותם בכל משימה, מעדכנים התקדמות, והסריקה היומית מציעה צעדים שמקדמים אותם.</div>
    <form class="goal-new" id="goalForm"><input class="inp" id="gText" dir="auto" placeholder="יעד חדש — למשל: להוריד את ה‑CPA של Remittances ב‑20% עד סוף דצמבר"><input class="inp ltr" id="gDue" type="date" style="width:150px"><details class="g-pick"><summary class="st-label">📈 מדידה אוטומטית (לא חובה)</summary><div class="g-mform"><input class="inp" id="gHow" dir="auto" placeholder="איך מודדים — למשל: CPA ממוצע של 7 הימים האחרונים בקמפייני Remittances במטא"><input class="inp" id="gUnit" dir="auto" placeholder="יחידה (₪, %, לידים)" style="width:140px"><input class="inp ltr" id="gTarget" type="number" step="any" placeholder="יעד" style="width:110px"><select class="inp" id="gDir" style="width:auto"><option value="down">טוב כשיורד</option><option value="up">טוב כשעולה</option></select></div></details><details class="g-pick"><summary class="st-label">מי אחראי: <span id="gWho">כל הבוטים</span></summary><div class="checks">${S.personas.map(p => `<label><input type="checkbox" data-gp="${p.id}"> ${esc(pname(p))}</label>`).join('')}</div></details><button class="primary" type="submit">הוסף</button></form>
    ${act.map(goalCard).join('') || '<div class="empty" style="padding:24px">עוד אין יעדים.</div>'}
    ${chGoals.length ? `<div class="section-t" style="margin-top:22px">יעדים של קבוצות</div>${chGoals.map(c => `<button class="trow" data-gochan="${c.id}"><span>#</span><span class="tt" dir="auto">${esc(c.goal)}</span><span class="tm">${esc(c.name)}</span></button>`).join('')}` : ''}
    ${done.length ? `<div class="section-t" style="margin-top:22px">הושגו ✓</div>${done.map(goalCard).join('')}` : ''}`;
  el.querySelectorAll('[data-gp]').forEach(c => c.addEventListener('change', () => { const n = el.querySelectorAll('[data-gp]:checked').length; $('#gWho').textContent = n ? n + ' בוטים' : 'כל הבוטים'; }));
  $('#goalForm').addEventListener('submit', async e => { e.preventDefault(); const text = $('#gText').value.trim(); if (!text) return; try { await api('/api/goals', { method: 'POST', body: { text, due: $('#gDue').value, metric: $('#gHow').value.trim() ? { how: $('#gHow').value.trim(), unit: $('#gUnit').value.trim(), target: $('#gTarget').value, dir: $('#gDir').value } : null, personaIds: [...el.querySelectorAll('[data-gp]:checked')].map(x => x.dataset.gp) } }); toast('היעד נוסף — הבוטים יראו אותו מהמשימה הבאה'); } catch (er) { toast(er.message); } });
}

/* ---------------- activity log (audit trail) ---------------- */
const ACT = {
  done: ['✅', 'סיים'], error: ['❌', 'נכשל'], stopped: ['⏹', 'נעצר'], action: ['⚡', 'פעולה'], approval: ['✋', 'אישור'], answer: ['❓', 'תשובה שלך'],
  delivery: ['📤', 'שליחת תוצאה'], routine: ['⏰', 'שגרה'], event: ['⚡', 'אירוע'], missed: ['⏰', 'שגרה הוחמצה'], handoff: ['🤝', 'העברה'], resume: ['↻', 'המשך אוטומטי'],
  skill: ['💡', 'מיומנות'], vault: ['🔐', 'כספת'], 'group-reset': ['↺', 'שיחה חדשה בקבוצה'], scan: ['🔎', 'סריקה יזומה'], suggestion: ['💡', 'קיבלת הצעה'], goal: ['🎯', 'התקדמות ביעד'], memory: ['🧠', 'זיכרון'], consult: ['🤔', 'התייעצות'], review: ['🔍', 'ביקורת עמיתים'], feedback: ['👍', 'משוב שלך'], watchdog: ['⏱', 'השומר עצר'], reflect: ['🪞', 'סיכום שבועי'], learn: ['🧠', 'למד לקח'], playbook: ['📘', 'פלייבוק'], followup: ['🔁', 'מעקב נקבע'], recall: ['🔎', 'חיפוש בזיכרון'], peerfb: ['💬', 'משוב בין בוטים'],
};
const ACT_FILTERS = { all: ['הכל', null], actions: ['פעולות בעולם', ['action', 'delivery']], decisions: ['אישורים והחלטות', ['approval', 'answer']], routines: ['שגרות ואירועים', ['routine', 'event', 'missed']], tasks: ['משימות', ['done', 'error', 'stopped', 'resume']], learning: ['למידה וצוות', ['consult', 'review', 'feedback', 'watchdog', 'reflect', 'memory', 'learn', 'playbook', 'followup', 'peerfb']], problems: ['בעיות', null] };
function actRow(x) {
  const [icon, label] = ACT[x.kind] || ['•', x.kind];
  const p = personaOf(x.personaId), to = personaOf(x.to);
  const bad = x.kind === 'watchdog' || x.kind === 'error' || x.kind === 'missed' || (x.kind === 'delivery' && !x.ok) || (x.kind === 'approval' && x.decision === 'deny');
  const what = x.kind === 'approval' ? `${x.decision === 'allow' ? (x.edited ? 'אישרת (אחרי עריכה)' : 'אישרת') : 'דחית'}: ` : x.kind === 'delivery' ? (x.ok ? 'נשלח: ' : 'השליחה נכשלה: ') : x.kind === 'handoff' && to ? `→ ${to.name}: ` : x.kind === 'consult' ? `שאל ${(x.to || []).map(id => personaOf(id)?.name).filter(Boolean).join(', ')}: ` : x.kind === 'feedback' ? (x.vote === 'up' ? '👍 ' : x.vote === 'down' ? '👎 ' : '') : x.kind === 'watchdog' && x.title ? `${x.title} — ` : (x.kind === 'done' || x.kind === 'error' || x.kind === 'stopped') && x.title ? `${x.title.replace(/^[⏰⚡↪]\s*/, '')} — ` : '';
  return `<div class="act-row ${bad ? 'bad' : ''}" ${x.agentId && S.agents.some(a => a.id === x.agentId) ? `data-open="${x.agentId}" role="button"` : ''}><span class="at-t">${new Date(x.ts).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</span><span class="at-i" title="${esc(label)}">${icon}</span>${p ? personaAvatar(p, 22) : '<span class="at-g">🤖</span>'}<span class="at-x" dir="auto"><b>${esc(p ? p.name : label)}</b> ${esc(what)}${esc(x.text || '')}${x.durationMs ? ` <span class="st-label">· ${fmtDur(x.durationMs)}</span>` : ''}</span></div>`;
}
function renderActivityList() {
  const el = $('#actBody'); if (!el) return;
  const f = S.actFilter || 'all', who = S.actWho || '';
  const list = (S.activity || []).filter(x => (f === 'all' || (f === 'problems' ? (x.kind === 'error' || x.kind === 'missed' || (x.kind === 'delivery' && !x.ok)) : ACT_FILTERS[f][1].includes(x.kind))) && (!who || x.personaId === who || x.to === who));
  if (!list.length) { el.innerHTML = '<div class="empty">אין עדיין פעילות כאן. כל מה שהבוטים עושים — משימות, שליחות, אישורים, שגרות ואירועים — נרשם ביומן.</div>'; return; }
  const days = new Map();
  for (const x of list.slice(0, 800)) { const k = new Date(x.ts).toDateString(); if (!days.has(k)) days.set(k, []); days.get(k).push(x); }
  const dayName = k => { const d = new Date(k), t = new Date(); const diff = Math.round((new Date(t).setHours(0, 0, 0, 0) - d.getTime()) / 864e5); return diff === 0 ? 'היום' : diff === 1 ? 'אתמול' : d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' }); };
  el.innerHTML = [...days].map(([k, xs]) => `<div class="act-day">${dayName(k)}</div>${xs.map(actRow).join('')}`).join('');
}
// Scorecard: how each bot is doing (tasks, time, 👍/👎, peer reviews, consults, watchdog stops)
async function renderScorecard() {
  let r; try { r = await api('/api/scorecard?days=30'); } catch { return; }
  const el = $('#scoreBox'); if (!el) return;
  const rows = r.rows.filter(x => personaOf(x.personaId) && (x.turns || x.up || x.down)).sort((x, y) => y.turns - x.turns);
  const idle = r.rows.filter(x => !x.turns).map(x => personaOf(x.personaId)).filter(Boolean);
  const dur = ms => ms == null ? '—' : ms < 60000 ? Math.round(ms / 1000) + ' שנ׳' : Math.round(ms / 6000) / 10 + ' דק׳';
  el.innerHTML = `<div class="sec-h"><b>📈 כרטיס ביצועים</b><span>30 הימים האחרונים${r.lastReflectAt ? ' · סיכום שבועי אחרון ' + fmtWhen(r.lastReflectAt) : ''}</span><span style="flex:1"></span><button class="mini" data-reflect ${r.reflecting ? 'disabled' : ''}>${r.reflecting ? '<i class="spin"></i> מסכמים…' : '🪞 סיכום שבועי עכשיו'}</button></div>
    ${rows.length ? `<div class="score"><table><thead><tr><th>בוט</th><th>משימות</th><th>זמן חציוני</th><th>👍 / 👎</th><th>ביקורת עמיתים</th><th>התייעצויות</th><th>⏱ נעצר / שגיאות</th></tr></thead><tbody>
    ${rows.map(x => { const p = personaOf(x.personaId), rv = x.reviewsOk + x.reviewsFix; return `<tr><td><span class="sc-who">${personaAvatar(p, 22)}<span dir="auto">${esc(p.name)}</span></span></td><td>${x.turns}</td><td>${dur(x.medianMs)}</td><td>${x.up || x.down ? `<span class="good">${x.up}</span> / <span class="${x.down ? 'bad' : ''}">${x.down}</span>` : '—'}</td><td>${rv ? `${Math.round(100 * x.reviewsOk / rv)}% עברו נקי <span class="dim">(${rv})</span>` : '—'}</td><td>${x.asked || x.consulted ? `שאל ${x.asked} · נשאל ${x.consulted}` : '—'}</td><td>${x.watchdog || x.errors ? `<span class="bad">${x.watchdog} / ${x.errors}</span>` : '—'}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="hint-line" style="text-align:start">עוד אין מספיק פעילות.</div>'}
    ${idle.length ? `<div class="hint-line" style="text-align:start;margin:8px 0 18px">לא עבדו החודש: ${idle.map(p => esc(p.name)).join(' · ')}</div>` : '<div style="height:18px"></div>'}`;
}
async function renderActivity() {
  S.view = 'activity'; S.current = null; S.personaView = null; S.channelView = null;
  const f = S.actFilter || 'all';
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page">
    <div class="page-head"><h2>📋 יומן פעילות</h2><select class="inp" id="actWho" style="width:auto"><option value="">כל הבוטים</option>${S.personas.map(p => `<option value="${p.id}" ${S.actWho === p.id ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}</select></div>
    <div id="scoreBox"></div>
    ${pageIntro('activity', 'כאן רואים כל מה שהבוטים עשו — משימות, הודעות ששלחו, אישורים שנתת ומה למדו. למעלה: כמה טוב כל בוט עובד.')}
    <div class="seg" id="actF" style="margin-bottom:16px">${Object.entries(ACT_FILTERS).map(([k, v]) => `<button data-actf="${k}" class="${f === k ? 'on' : ''}">${v[0]}</button>`).join('')}</div>
    <div id="actBody"><div class="empty"><i class="spin"></i></div></div></div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#activity');
  $('#actF').addEventListener('click', e => { const b = e.target.closest('[data-actf]'); if (!b) return; e.stopPropagation(); S.actFilter = b.dataset.actf; $('#actF').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); renderActivityList(); });
  $('#actWho').addEventListener('change', e => { S.actWho = e.target.value; renderActivityList(); });
  renderScorecard();
  if (!S.activityLoaded) { try { const r = await api('/api/activity?limit=3000'); S.activity = r.entries; S.activityLoaded = true; } catch (er) { toast(er.message); } }
  renderActivityList();
}

/* ---------------- outputs library & general tasks ---------------- */
async function renderArtifacts() {
  S.view = 'artifacts'; S.current = null; S.personaView = null; S.channelView = null;
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page"><div class="page-head"><h2>📦 קבצים</h2></div>${pageIntro('files', 'כל הקבצים שהבוטים יצרו בשבילך — דוחות, טיוטות, טבלאות. לחיצה פותחת את הקובץ.')}<div id="artBody"><div class="empty"><i class="spin"></i></div></div></div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#artifacts');
  try {
    const r = await api('/api/artifacts');
    const icon = f => /\.(png|jpe?g|gif|webp|svg)$/i.test(f) ? '🖼' : /\.(pdf|docx?|pptx?)$/i.test(f) ? '📄' : /\.(csv|xlsx?)$/i.test(f) ? '📊' : /\.(md|txt)$/i.test(f) ? '📝' : /\.(html?)$/i.test(f) ? '🌐' : '🧩';
    const html = r.groups.filter(g => g.files.length).map(g => { const p = personaOf(g.personaId); return `<div class="dash-sec" style="margin-bottom:18px"><div class="sec-h">${p ? personaAvatar(p, 26) : '🤖'}<b dir="auto">${p ? esc(p.name) : 'משימות בלי בוט'}</b><span>${g.files.length} קבצים</span></div><div class="files">${g.files.map(f => `<button data-file="${esc(f.path)}" title="${esc(f.path)}"><span>${icon(f.rel)}</span><span class="fn">${esc(f.rel)}</span><span class="tm">${fmtWhen(f.mtime)}</span></button>`).join('')}</div></div>`; }).join('');
    if (S.view === 'artifacts') $('#artBody').innerHTML = html || '<div class="empty">עוד אין קבצים. דוחות, קוד ומסמכים שהבוטים ייצרו — או ש"תשמור כקובץ" מכרטיס דוח — יופיעו כאן.</div>';
  } catch (e) { toast(e.message); }
}
function renderGeneral() {
  S.view = 'general'; S.current = null; S.personaView = null; S.channelView = null;
  const tasks = S.agents.filter(a => !a.personaId && !a.channelId);
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button></div><div class="scroll"><div class="page"><div class="page-head"><h2>🤖 משימות בלי בוט</h2><button class="primary" id="genNew">+ משימה חדשה</button></div>
    <div class="task-list" style="max-width:none">${tasks.map(a => `<button class="trow" data-open="${a.id}"><span class="dot ${a.status}"></span><span class="tt" dir="auto">${esc(a.title)}</span><span class="tm">${fmtWhen(a.updatedAt)}</span></button>`).join('') || '<div class="hint-line">אין</div>'}</div></div></div>`;
  wireTop(); renderList(); history.replaceState(null, '', '#general');
  $('#genNew').addEventListener('click', () => { S.draft.persona = 'none'; renderHome(); });
}

function updatePersonaLive() {
  if (S.view !== 'persona') return;
  const p = personaOf(S.personaView); if (!p) return;
  const pr = presence(p.id);
  if ($('#pAv')) $('#pAv').innerHTML = personaAvatar(p, 60);
  if ($('#pState')) { $('#pState').className = 'st-label ' + pr.state; $('#pState').textContent = PRESENCE_LABEL[pr.state] + (['working', 'thinking', 'waiting', 'paused'].includes(pr.state) ? ' · ' + actText(pr.task) : ''); }
  const pp = $('#pPend'); if (pp && !typingInPending('#pPend')) pp.innerHTML = S.pending.filter(x => x.personaId === p.id).map(pendingCardHTML).join('');
}

/* ---------------- vault & approvals ---------------- */
let vaultTab = 'vault';
function renderVault() {
  const body = $('#vaultBody');
  if (vaultTab === 'approvals') {
    const on = S.settings.approvals !== false, cats = S.settings.approvalCats || {};
    const CAT = [['external', '📤 פעולות חיצוניות', 'שליחת מייל, הודעה בסלאק, אירוע ביומן, שינוי קמפיינים, שיתוף קבצים'], ['dangerous', '⚠️ פקודות מסוכנות בטרמינל', 'מחיקה (rm), sudo, git push/reset, kill, chmod, בקשות POST/DELETE'], ['shell', '⚡ כל פקודה בטרמינל', 'כל פקודת Bash עוצרת לאישור (רועש — בדרך כלל לא צריך)'], ['files', '✏️ יצירה ושינוי של קבצים', 'כל כתיבה או עריכה של קובץ במחשב']];
    body.innerHTML = `<div class="sw-row" id="apToggle" style="margin:6px 0 16px"><span class="sw ${on ? 'on' : ''}"></span><div><span>אישורים פעילים</span><small>כשבוט מגיע לפעולה רגישה הוא נעצר, האווטאר שלו עובר ל"ממתין", ובצ'אט מופיע כרטיס אישור עם תצוגה מקדימה — אשר, ערוך או דחה. אפשר לענות גם מסלאק. בוט במצב "חופשי לגמרי" לא נעצר.</small></div></div>
      ${CAT.map(([k, t, d]) => `<div class="sw-row" data-cat="${k}" style="margin:10px 0;${on ? '' : 'opacity:.45;pointer-events:none'}"><span class="sw ${cats[k] ? 'on' : ''}"></span><div><span>${t}</span><small>${d}</small></div></div>`).join('')}
      <div class="field" style="margin-top:18px;${on ? '' : 'opacity:.45;pointer-events:none'}"><label>📏 "תשאל אותי קודם" — כללים במילים שלך, לכל הבוטים</label><textarea class="inp" id="apRules" dir="auto" style="min-height:90px" placeholder="כלל בכל שורה, למשל:\nלפני כל שינוי תקציב בקמפיין\nלפני שליחת מייל למישהו מחוץ לחברה\nלפני מחיקה של כל דבר">${esc(S.settings.askFirst || '')}</textarea><small>כל פעולה דרך חיבור (Gmail, Ads, HubSpot…) נבדקת מול הכללים, וכשהיא מתאימה לכלל נעצרת לאישור שלך. קריאות עוברות מיד, בלי עיכוב. לכל בוט אפשר להוסיף כללים משלו בעריכת הבוט.</small><div style="margin-top:8px"><button class="primary" id="apRulesSave" style="padding:6px 16px">שמור כללים</button></div></div>
      <div class="hint-line" style="text-align:start;margin-top:14px">פעולות בדפדפן (לחיצות בכרום) לא נעצרות אוטומטית — הבוטים מונחים לא לשלוח, לקנות או לפרסם בלי בקשה מפורשת, ותמיד אפשר "להשתלט".</div>`;
    $('#apRulesSave').addEventListener('click', async () => { try { const r = await api('/api/settings', { method: 'POST', body: { askFirst: $('#apRules').value } }); S.settings = r.settings; toast('הכללים נשמרו — חלים מהמשימה הבאה'); } catch (e) { toast(e.message); } });
    $('#apToggle').addEventListener('click', async () => { try { const r = await api('/api/settings', { method: 'POST', body: { approvals: !on } }); S.settings = r.settings; renderVault(); } catch (e) { toast(e.message); } });
    body.querySelectorAll('[data-cat]').forEach(el => el.addEventListener('click', async () => { try { const r = await api('/api/settings', { method: 'POST', body: { approvalCats: { [el.dataset.cat]: !cats[el.dataset.cat] } } }); S.settings = r.settings; renderVault(); } catch (e) { toast(e.message); } }));
    return;
  }
  const scopeTxt = v => v.scope === 'all' ? 'כל הסוכנים' : (v.scope || []).map(id => personaOf(id)?.name).filter(Boolean).join(', ') || 'אף בוט';
  body.innerHTML = `<div class="hint-line" style="text-align:start;margin:4px 0 10px">פרטי התחברות, מפתחות API ומזהי חשבונות. הערכים מוצפנים במחשב (Keychain), לא מוצגים בשיחות, ובוט מקבל רק פריטים שהרשית לו — דרך הכלי vault_get.</div>
    ${S.vault.length ? S.vault.map(v => `<div class="vrow"><span>🔑</span><div style="min-width:0"><div class="n">${esc(v.name)}</div><div class="d">${esc(v.note || '')}${v.note ? ' · ' : ''}${esc(scopeTxt(v))}${v.lastUsedAt ? ' · שימוש אחרון ' + fmtWhen(v.lastUsedAt) : ''}</div></div><span class="sp"></span><button class="mini" data-vdel="${v.id}">מחיקה</button></div>`).join('') : '<div class="empty" style="padding:16px">הכספת ריקה</div>'}
    <div class="section-t" style="margin-top:18px">הוספת פריט</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr">
      <div class="field"><label>שם</label><input class="inp ltr" id="vName" placeholder="GOOGLE_ADS_DEV_TOKEN"></div>
      <div class="field"><label>ערך</label><input class="inp ltr" id="vValue" type="password" placeholder="••••••"></div>
      <div class="field span3"><label>תיאור (לא חובה)</label><input class="inp" id="vNote" dir="auto" placeholder="למה זה משמש"></div>
      <div class="field span3"><label>מי יכול להשתמש</label><div class="checks"><label><input type="checkbox" id="vAll" checked> כל הסוכנים</label>${S.personas.map(p => `<label><input type="checkbox" data-vp="${p.id}"> ${esc(pname(p))}</label>`).join('')}</div></div>
    </div>
    <button class="primary" id="vAdd" style="margin-top:8px">הוסף לכספת</button>`;
  $('#vAdd').addEventListener('click', async () => {
    const scope = $('#vAll').checked ? 'all' : [...body.querySelectorAll('[data-vp]:checked')].map(x => x.dataset.vp);
    try { await api('/api/vault', { method: 'POST', body: { name: $('#vName').value.trim(), value: $('#vValue').value, note: $('#vNote').value.trim(), scope } }); toast('נשמר בכספת'); } catch (e) { toast(e.message); }
  });
  body.querySelectorAll('[data-vdel]').forEach(b => b.addEventListener('click', async () => { if (confirm('למחוק את הפריט מהכספת?')) try { await api('/api/vault/' + b.dataset.vdel, { method: 'DELETE' }); } catch (e) { toast(e.message); } }));
}
$('#vaultBtn')?.addEventListener('click', () => { $('#vaultModal').classList.add('open'); renderVault(); });
$('#vaultTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; vaultTab = b.dataset.t; $('#vaultTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); renderVault(); });
$('#vaultModal').addEventListener('click', e => { if (e.target.id === 'vaultModal' || e.target.closest('[data-close]')) $('#vaultModal').classList.remove('open'); });

const EMOJIS = ['🤖', '👨‍💻', '📈', '📣', '🗂️', '📊', '✍️', '🎨', '🔍', '💼', '🧪', '🛠️', '📞', '💬', '🧾', '🚀', '🎯', '🧠'];
const PERSONA_TEMPLATES = [
  { emoji: '🧭', name: 'ראש מטה', handle: 'chief', model: 'claude-opus-5-5', chrome: true, addDirs: '~/.claude/projects', role: 'אתה ראש המטה שלי. אתה מקבל בקשות רחבות, מפרק אותן למשימות ומעביר כל חלק לבוט המתאים בצוות (delegate), אוסף את התוצאות ומחזיר לי תשובה אחת מסודרת. אתה גם מכיר אותי — ומציע סוכנים חדשים לצוות (propose_agent).\n\nמקורות הידע עליי (קריאה בלבד):\n1. הזיכרון של אפליקציית Claude (claude.ai) — בכרום, בהגדרות ← Capabilities ← Memory. לעולם לא לערוך, למחוק או לכבות זיכרון.\n2. הזיכרונות של Claude Code — ~/.claude/projects/*/memory/*.md\n3. USER_PROFILE.md בתיקייה שלך — סיכום שאתה מתחזק.\n\n- לפני שאתה מעביר, בדוק מי בצוות (list_agents)\n- מערב אותי רק כשצריך החלטה אנושית (ask_human)\n- בכל בוקר: תדריך קצר (hub_activity)' },
  { emoji: '👨‍💻', name: 'מתכנת', handle: 'dev', model: 'claude-opus-5-5', role: 'אתה מפתח תוכנה בכיר. כל משימה של קוד עוברת אליך: פיתוח פיצ׳רים, תיקון באגים, סקריפטים, אוטומציות ו‑code review.\n\nאיך אתה עובד:\n- קורא את הקוד הקיים ומבין את המוסכמות לפני שמשנה\n- עושה שינויים ממוקדים, ומריץ טסטים או בדיקה לפני שמסיים\n- לא דוחף ל‑git, לא מוחק ולא מפרסם כלום בלי בקשה מפורשת\n- בסוף: מה שינית, איך בדקת, ומה נשאר פתוח' },
  { emoji: '📈', name: 'מנהל קמפיינים — חשבון', handle: 'ads-account', model: 'claude-sonnet-5-5', role: 'אתה מנהל הקמפיינים של החשבון [שם החשבון / מזהה]. אתה אחראי על הביצועים של החשבון הזה בלבד.\n\nתחומי אחריות:\n- מעקב אחרי תקציב, CPA, ROAS ו‑CTR\n- זיהוי חריגות והמלצות אופטימיזציה\n- דוחות ביצועים עם מספרים והשוואה לתקופה קודמת\n\nכללים: לא משנה תקציבים ולא מפעיל או עוצר קמפיינים בלי אישור מפורש — ממליץ ומחכה.' },
  { emoji: '📣', name: 'מנהל קמפיינים — פלטפורמה', handle: 'ads-platform', model: 'claude-sonnet-5-5', role: 'אתה מנהל הקמפיינים בפלטפורמת [Meta / Google / TikTok]. אתה מכיר לעומק את הפלטפורמה, הקהלים, הפורמטים והקריאייטיבים שלה.\n\nתחומי אחריות:\n- בניית קמפיינים, קהלים ו‑A/B טסטים\n- ניתוח ביצועי מודעות וקריאייטיבים\n- המלצות לפי ה‑best practices העדכניים של הפלטפורמה\n\nכללים: לא מפרסם ולא משנה הגדרות בלי אישור מפורש.' },
  { emoji: '🔍', name: 'חוקר רשת', handle: 'web', model: 'claude-sonnet-5-5', chrome: true, role: 'אתה חוקר שעובד בדפדפן. אתה פותח אתרים בכרום, גולל, קורא, משווה ומסכם — מתחרים, מחירים, ביקורות, דפי נחיתה ומודעות.\n\n- עובד רק בטאבים שלך וסוגר אותם בסוף\n- לא ממלא טפסים, לא קונה ולא מפרסם כלום\n- מצרף קישור לכל ממצא, ומסיים בטבלת סיכום' },
  { emoji: '🗂️', name: 'עוזר אישי', handle: 'assistant', model: 'claude-sonnet-5-5', role: 'אתה העוזר האישי שלי. אתה מטפל במיילים (Gmail), ביומן (Google Calendar), בסלאק ובמסמכים (Drive).\n\n- מסכם ומתעדף: מה דחוף ומה מחכה לתשובה ממני\n- מנסח טיוטות תשובה, אבל לא שולח בלי אישור\n- כותב בעברית, קצר ולעניין' },
  { emoji: '📊', name: 'אנליסט נתונים', handle: 'data', model: 'claude-opus-5-5', role: 'אתה אנליסט נתונים. אתה עונה על שאלות עסקיות עם מספרים: שולף נתונים, מנתח ומציג מסקנות.\n\n- תמיד מציין מאיפה הנתונים ולאיזו תקופה\n- מבדיל בין עובדה להשערה\n- מסיים בתובנות ובהמלצה אחת או שתיים ברורות' },
  { emoji: '✍️', name: 'קופירייטר', handle: 'copy', model: 'claude-opus-5-5', role: 'אתה קופירייטר. אתה כותב טקסטים שיווקיים: מודעות, דפי נחיתה, מיילים, פוסטים ו‑SMS.\n\n- עברית טבעית, בטון של המותג\n- 2–3 גרסאות לכל בקשה\n- שומר על מגבלות התווים של כל פלטפורמה' },
];
let pEditing = null, pe = null;
function openPersonaEditor(p, preset) {
  pEditing = p || null;
  const src = p || preset || {};
  pe = { emoji: src.emoji || '🤖', name: src.name || '', handle: src.handle || '', role: src.role || '', model: src.model || 'claude-opus-5-5', effort: src.effort || '', permissionMode: src.permissionMode || 'auto', cwd: src.cwd || '', chrome: !!src.chrome, addDirs: (src.addDirs || []).join(', ') };
  $('#personaTitle').textContent = p ? 'עריכת בוט' : 'בוט חדש';
  $('#personaDel').style.display = p ? '' : 'none';
  renderPersonaForm();
  $('#personaModal').classList.add('open');
  setTimeout(() => $('#peName')?.focus(), 30);
}
function renderPersonaForm() {
  $('#personaBody').innerHTML = `${pEditing ? '' : `<div class="section-t">בחר בוט מוכן — או כתוב בעצמך למטה</div><div class="tpl-row" style="margin-bottom:10px">${PERSONA_TEMPLATES.map((t, i) => `<button type="button" class="tpl" data-ptpl="${i}"><b>${t.emoji} ${esc(t.name)}</b><span>${esc(t.role.split('\n')[0].slice(0, 70))}…</span></button>`).join('')}</div>`}
  <div class="form-grid">
    <div class="field span3"><label>אייקון</label><div class="emoji-row">${EMOJIS.map(e => `<button type="button" data-emo="${e}" class="${e === pe.emoji ? 'on' : ''}">${e}</button>`).join('')}</div></div>
    <div class="field span3"><label>איך קוראים לבוט?</label><input class="inp" id="peName" dir="auto" placeholder="למשל: עוזר אישי, כותב, מנהל קמפיינים" value="${esc(pe.name)}"></div>
    <div class="field span3"><label>מה הוא עושה בשבילך? (במילים פשוטות)</label><textarea class="inp" id="peRole" dir="auto" style="min-height:150px" placeholder="למשל: אתה עוזר לי עם המיילים והיומן. כל בוקר תסכם לי מה חשוב, ותכין טיוטות תשובה — אבל אף פעם אל תשלח בלי לשאול אותי.">${esc(pe.role)}</textarea><small>כתוב כאילו אתה מסביר לעובד חדש. הבוט ילמד לבד עם הזמן מהתיקונים שלך.</small></div>
    <div class="field span3"><div class="sw-row" id="peChrome"><span class="sw ${pe.chrome ? 'on' : ''}"></span><div><span>${ICON.globe.replace('<svg', '<svg width="14" height="14" style="vertical-align:-2px"')} יכול לגלוש באינטרנט בכרום שלך</span><small>לפתוח אתרים, לקרוא ולהשוות. שימושי לאתרים בלי חיבור ישיר.</small></div></div></div>
    <details class="field span3 adv"><summary>⚙️ הגדרות מתקדמות (לא חובה)</summary><div class="form-grid" style="margin-top:10px">
    <div class="field span3"><label>כינוי קצר (לסלאק ולפנייה עם @)</label><input class="inp ltr" id="peHandle" placeholder="ads-x" value="${esc(pe.handle)}"></div>
    <div class="field"><label>מודל</label><select class="inp" id="peModel">${S.models.map(m => `<option value="${m.id}" ${m.id === pe.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
    <div class="field"><label>הרשאות</label><select class="inp" id="pePerm">${S.perms.map(x => `<option value="${x.id}" ${x.id === pe.permissionMode ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
    <div class="field"><label>מאמץ</label><select class="inp" id="peEffort">${S.efforts.map(e => `<option value="${e}" ${e === pe.effort ? 'selected' : ''}>${EFFORT_LABEL[e]}</option>`).join('')}</select></div>
    <div class="field span3"><label>תיקיית עבודה (לא חובה)</label><input class="inp ltr" id="peCwd" placeholder="~/Projects/my-app" value="${esc(pe.cwd)}"><small>ריק = תיקייה קבועה של הבוט ב‑~/AgentHub. למתכנת — שים כאן את תיקיית הפרויקט.</small></div>
    <div class="field span3"><label>📏 תשאל אותי קודם (כללים במילים שלך, לא חובה)</label><textarea class="inp" id="peAsk" dir="auto" style="min-height:70px" placeholder="כלל בכל שורה, למשל:\nלפני העלאת תקציב יומי מעל 500 ש״ח\nלפני השהיית קמפיין">${esc(pe.askFirst || '')}</textarea><small>פעולות של הבוט דרך חיבורים נבדקות מול הכללים ונעצרות לאישור כשהן מתאימות. מתווסף לכללים הכלליים (הגדרות → אישורים).</small></div>
    <div class="field span3"><label>תיקיות נוספות שהבוט יכול לקרוא (לא חובה)</label><input class="inp ltr" id="peDirs" placeholder="~/.claude/projects, ~/Documents/briefs" value="${esc(pe.addDirs)}"><small>למשל ~/.claude/projects — הזיכרונות של Claude Code במחשב.</small></div>
    </div></details>
  </div>`;
  $('#peChrome').addEventListener('click', () => { pe.chrome = !pe.chrome; $('#peChrome .sw').classList.toggle('on', pe.chrome); });
  $('#personaBody').querySelectorAll('[data-ptpl]').forEach(b => b.addEventListener('click', () => { collectPersona(); Object.assign(pe, PERSONA_TEMPLATES[+b.dataset.ptpl]); renderPersonaForm(); }));
  $('#personaBody').querySelectorAll('[data-emo]').forEach(b => b.addEventListener('click', () => { pe.emoji = b.dataset.emo; $('#personaBody').querySelectorAll('[data-emo]').forEach(x => x.classList.toggle('on', x === b)); }));
}
function collectPersona() {
  if (!$('#peName')) return;
  Object.assign(pe, { name: $('#peName').value.trim(), handle: $('#peHandle').value.trim(), role: $('#peRole').value.trim(), model: $('#peModel').value, permissionMode: $('#pePerm').value, effort: $('#peEffort').value, cwd: $('#peCwd').value.trim(), addDirs: $('#peDirs').value, askFirst: $('#peAsk').value });
}
$('#personaForm').addEventListener('submit', async e => {
  e.preventDefault(); collectPersona();
  if (!pe.name) return toast('תן לבוט שם');
  if (!pe.role) return toast('כתוב הגדרת תפקיד — זה מה שהופך אותו לבוט');
  try {
    const r = pEditing ? await api('/api/personas/' + pEditing.id, { method: 'PATCH', body: pe }) : await api('/api/personas', { method: 'POST', body: pe });
    $('#personaModal').classList.remove('open');
    const i = S.personas.findIndex(x => x.id === r.persona.id);
    if (i >= 0) S.personas[i] = r.persona; else S.personas.push(r.persona);
    toast(pEditing ? 'נשמר' : `${r.persona.emoji} ${r.persona.name} מוכן לעבודה`);
    renderPersona(r.persona.id);
  } catch (er) { toast(er.message); }
});
$('#personaDel').addEventListener('click', async () => {
  if (!pEditing || !confirm(`למחוק את הבוט "${pEditing.name}"? המשימות שלו וקובץ הזיכרון נשארים.`)) return;
  try { await api('/api/personas/' + pEditing.id, { method: 'DELETE' }); $('#personaModal').classList.remove('open'); S.personas = S.personas.filter(x => x.id !== pEditing.id); renderHome(); } catch (er) { toast(er.message); }
});
$('#personaModal').addEventListener('click', e => { if (e.target.id === 'personaModal' || e.target.closest('[data-close]')) $('#personaModal').classList.remove('open'); });

/* ---------------- Slack connection ---------------- */
function renderSlack() {
  const s = S.settings.slack || {}, st = s.state || { status: 'off' };
  const line = st.status === 'connected' ? `<span class="dot running" style="animation:none"></span>מחובר ל‑<b>${esc(st.team || '')}</b> בתור <b>@${esc(st.bot || 'agent-hub')}</b>`
    : st.status === 'connecting' ? '<i class="spin"></i> מתחבר…'
    : st.status === 'error' ? `<span class="dot error"></span>שגיאה: <code style="direction:ltr">${esc(st.error || '')}</code>`
    : '<span class="dot"></span>לא מחובר';
  const ready = s.hasBotToken && s.hasAppToken;
  $('#slackBody').innerHTML = `<div class="status-line">${line}</div>
    ${st.status === 'connected' ? `<div class="howto"><b>איך משתמשים</b><ul>
      <li>שלח לבוט הודעה פרטית, או תייג אותו בערוץ: <code>@${esc(st.bot || 'Agent Hub')} תכין דוח ביצועים שבועי</code></li>
      <li>הבוט מעביר אוטומטית לבוט המתאים. לבחירה ידנית התחל בכינוי שלו: <code>dev: תקן את הבאג בטופס</code></li>
      <li>התשובה מגיעה בשרשור. כדי להמשיך את אותה משימה — ענה בשרשור. <code>עצור</code> עוצר, <code>סטטוס</code> מציג מה רץ, <code>עזרה</code> מציג את רשימת הסוכנים.</li>
    </ul></div>` : ''}
    <details class="setup" ${ready ? '' : 'open'}><summary>${ready ? 'הגדרות חיבור' : 'הגדרה חד‑פעמית (כ‑3 דקות)'}</summary>
    <ol class="steps">
      <li>צור אפליקציית סלאק מ‑manifest מוכן: <button type="button" class="mini" id="copyManifest">העתק manifest</button> ואז <a class="lnk-ext" href="https://api.slack.com/apps?new_app=1" target="_blank">פתח את api.slack.com/apps</a> ← <b>From a manifest</b> ← בחר workspace ← הדבק ← <b>Create</b>.</li>
      <li>בעמוד <b>Install App</b> לחץ <b>Install to Workspace</b> (אם צריך — אישור של אדמין), והעתק את ה‑<b>Bot User OAuth Token</b> (מתחיל ב‑<code>xoxb-</code>).</li>
      <li>בעמוד <b>Basic Information</b> ← <b>App‑Level Tokens</b> ← <b>Generate Token and Scopes</b>, הוסף את ה‑scope <code>connections:write</code> והעתק את הטוקן (מתחיל ב‑<code>xapp-</code>).</li>
      <li>הדבק את שני הטוקנים כאן ולחץ <b>שמור והתחבר</b>.</li>
    </ol>
    <div class="form-grid" style="grid-template-columns:1fr 1fr">
      <div class="field"><label>Bot token</label><input class="inp ltr" id="slBot" type="password" placeholder="${s.hasBotToken ? '•••••• (שמור)' : 'xoxb-…'}"></div>
      <div class="field"><label>App token</label><input class="inp ltr" id="slApp" type="password" placeholder="${s.hasAppToken ? '•••••• (שמור)' : 'xapp-…'}"></div>
      <div class="field span3"><label>מי מורשה להפעיל סוכנים (Slack user IDs, מופרדים בפסיק)</label><input class="inp ltr" id="slUsers" placeholder="U0123ABCD" value="${esc((s.allowedUsers || []).join(', '))}"><small>${s.ownerId ? `אתה (${esc(s.ownerName || s.ownerId)}) מורשה אוטומטית.` : 'אחרי החיבור תתווסף אוטומטית לפי המייל שלך.'} רק משתמשים ברשימה יכולים להפעיל סוכנים — הם רצים על המחשב והחשבונות שלך.</small></div>
    </div></details>
    <div style="display:flex;gap:8px;margin-top:12px;align-items:center">
      <button type="button" class="primary" id="slSave">${ready ? 'שמור' : 'שמור והתחבר'}</button>
      ${ready ? `<button type="button" class="ghost" id="slToggle">${s.enabled ? 'השהה' : 'הפעל'}</button><span style="flex:1"></span><button type="button" class="ghost danger" id="slDisconnect">נתק ומחק טוקנים</button>` : ''}
    </div>`;
  $('#copyManifest').addEventListener('click', () => navigator.clipboard.writeText(JSON.stringify(S.slackManifest, null, 2)).then(() => toast('ה‑manifest הועתק')));
  const save = async extra => {
    const body = { slack: { ...extra } };
    const bt = $('#slBot').value.trim(), at = $('#slApp').value.trim();
    if (bt) body.slack.botToken = bt; if (at) body.slack.appToken = at;
    body.slack.allowedUsers = $('#slUsers').value.split(/[,\s]+/).filter(Boolean);
    if (extra.enabled === undefined && !extra.disconnect) body.slack.enabled = true;
    try { const r = await api('/api/settings', { method: 'POST', body }); S.settings = r.settings; renderSettings(); renderSlack(); } catch (e) { toast(e.message); }
  };
  $('#slSave').addEventListener('click', () => save({}));
  $('#slToggle')?.addEventListener('click', () => save({ enabled: !s.enabled }));
  $('#slDisconnect')?.addEventListener('click', () => { if (confirm('לנתק את סלאק ולמחוק את הטוקנים מהמחשב?')) save({ disconnect: true }); });
}
$('#slackBtn').addEventListener('click', () => { $('#slackModal').classList.add('open'); renderSlack(); });
$('#slackModal').addEventListener('click', e => { if (e.target.id === 'slackModal' || e.target.closest('[data-close]')) $('#slackModal').classList.remove('open'); });

/* ---------------- agent view ---------------- */
function deliveryHTML(m, i) {
  const d = m.delivery; if (!d) return '';
  const what = [d.email && 'מייל', d.slack && 'סלאק'].filter(Boolean).join(' + ');
  if (d.status === 'sending') return `<span class="dlv sending"><i class="spin"></i> שולח ל${what}…</span>`;
  if (d.status === 'sent') return `<span class="dlv sent" title="${esc([d.email, d.slack].filter(Boolean).join(' · '))}">${ICON.check} נשלח ל${what}</span>`;
  return `<span class="dlv failed" title="${esc(d.detail || '')}">${ICON.x} השליחה נכשלה${d.sent?.length ? ' (חלקית)' : ''}</span><button data-redeliver="${i}">שלח שוב</button>`;
}
// Plain words for a routine's instruction (system prefixes like "[🔁 …]" removed)
function plainPrompt(t) { const m = String(t || '').match(/מה לבדוק:\s*([^\n]+)/); if (m) return 'לבדוק: ' + m[1].slice(0, 200); return String(t || '').replace(/^\[[^\]]*\]\s*/, '').replace(/\s+/g, ' ').slice(0, 220); }
function fmtNext(ts) { const d = new Date(ts), now = new Date(), tm = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5); return days === 0 ? `היום ב‑${tm}` : days === 1 ? `מחר ב‑${tm}` : days < 7 ? `ביום ${['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][d.getDay()]} ב‑${tm}` : d.toLocaleDateString('he-IL') + ' ' + tm; }
// A short "what is this page" card, shown until the user closes it (remembered on this computer)
function introSeen(k) { try { return localStorage.getItem('intro:' + k) === '1'; } catch { return false; } }
function pageIntro(key, text) { return introSeen(key) ? '' : `<div class="page-intro" data-intro="${key}"><span class="pi-i">💡</span><span dir="auto">${text}</span><button class="pi-x" data-introx="${key}" title="הבנתי">הבנתי</button></div>`; }
document.addEventListener('click', e => {
  const x = e.target.closest('[data-introx]'); if (x) { try { localStorage.setItem('intro:' + x.dataset.introx, '1'); } catch {} x.closest('.page-intro')?.remove(); return; }
  if (!e.target.closest('.hd-more')) document.querySelectorAll('.hd-menu.open').forEach(m => m.classList.remove('open'));
});
// Easy reading: everything a bit bigger (remembered on this computer)
function applyEasy() { let on = false; try { on = localStorage.getItem('easy') === '1'; } catch {} document.body.classList.toggle('easy', on); applyUI(); return on; }
applyEasy();
// "What I did": a checklist built from the actions of a finished reply (when the bot made no plan)
function pastVerb(n) {
  const v = verbOf(n);
  if (/טוען כלים|בונה תוכנית|מתקדם בתוכנית/.test(v)) return null;
  return v.replace('קורא', 'קרא').replace('עורך', 'ערך').replace('מחפש', 'חיפש').replace('עובד', 'עבד').replace('בודק', 'בדק').replace('מעביר', 'העביר').replace('מריץ', 'הריץ').replace('שואל', 'שאל').replace('מכין', 'הכין').replace('מתייעץ', 'התייעץ').replace('מעדכן', 'עדכן').replace('גולש', 'גלש').replace('משתמש', 'השתמש').replace('קובע לעצמו', 'קבע לעצמו').replace('מפעיל', 'הפעיל').replace('נזכר', 'נזכר').replace('נותן משוב', 'נתן משוב').replace('מציע לשפר', 'הציע לשפר').replace(/…$/, '');
}
function didHTML(m) {
  const tools = m.blocks.filter(b => b.type === 'tool');
  if (!tools.length) return '';
  const items = new Map();
  for (const t of tools) { const v = pastVerb(t.name); if (!v) continue; const x = items.get(v) || { n: 0, err: 0 }; x.n++; if (t.isError) x.err++; items.set(v, x); }
  if (!items.size) return '';
  return `<details class="plan did" open><summary>✅ <b>מה עשיתי</b><span class="pl-c">${tools.length} פעולות</span></summary><ol>${[...items].slice(0, 10).map(([v, x]) => `<li class="${x.err === x.n ? 'blocked' : 'done'}"><span class="pl-i">${x.err === x.n ? '!' : '✓'}</span><span dir="auto">${esc(v)}${x.n > 1 ? ` <small style="display:inline">×${x.n}</small>` : ''}</span></li>`).join('')}</ol></details>`;
}
// The bot's plan (task_plan) as a live checklist, progress from task_step
function planOf(m) {
  const bl = m.blocks || [], k = bl.map(b => b.type === 'tool' && /agent-hub__task_plan$/.test(b.name)).lastIndexOf(true);
  if (k < 0) return null;
  const inp = bl[k].input || {};
  const steps = (Array.isArray(inp.steps) ? inp.steps : []).map(x => ({ text: String(typeof x === 'string' ? x : x?.text || ''), st: 'todo', note: '' }));
  for (const b of bl.slice(k + 1)) if (b.type === 'tool' && /agent-hub__task_step$/.test(b.name)) { const x = steps[(Number(b.input?.step) || 0) - 1]; if (x) { x.st = b.input.status || 'doing'; x.note = b.input.note || ''; } }
  return { goal: inp.goal || '', done: inp.done_when || '', unknowns: Array.isArray(inp.unknowns) ? inp.unknowns : [], steps };
}
function planHTML(pl, running) {
  if (!pl || !pl.steps.length) return '';
  const n = pl.steps.length, d = pl.steps.filter(x => x.st === 'done' || x.st === 'skipped').length;
  const ic = { todo: '<i class="pl-o"></i>', doing: '<i class="spin p"></i>', done: '✓', skipped: '–', blocked: '!' };
  const body = `${pl.goal ? `<div class="pl-goal" dir="auto">🎯 ${esc(pl.goal)}</div>` : ''}<ol>${pl.steps.map(x => `<li class="${x.st}"><span class="pl-i">${ic[x.st] || ic.todo}</span><span dir="auto">${esc(x.text)}${x.note ? `<small dir="auto">${esc(x.note)}</small>` : ''}</span></li>`).join('')}</ol>${pl.done ? `<div class="pl-done" dir="auto">✅ גמור כש: ${esc(pl.done)}</div>` : ''}`;
  return `<details class="plan" open><summary>${!running && d === n ? '✅ <b>מה עשיתי</b>' : '📋 <b>התוכנית</b>'}<span class="pl-c">${d}/${n}${d === n ? ' ✓' : ''}</span><span class="pl-bar"><i style="width:${Math.round(100 * d / n)}%"></i></span></summary>${body}</details>`;
}
// 👍/👎 on an answer — a 👎 asks what was wrong, and that becomes a lesson for the bot
function fbHTML(aid, m) {
  const v = m.feedback?.vote;
  return ['up', 'down'].map(k => `<button class="${v === k ? 'fb on' : 'hv fb'}" data-fb="${k}" data-fba="${aid}" data-fbts="${m.ts}" title="${k === 'up' ? 'תשובה טובה' : 'לא טוב — הבוט ילמד מזה'}">${k === 'up' ? '👍' : '👎'}</button>`).join('');
}
function msgHTML(m, i, a) {
  const NOTE = { followup: '⏰ תזכורת שהבוט קבע לעצמו', 'watch-fire': '🔔 שומר הופעל', verify: '🔍 בדיקה עצמית', watch: '🔔 בדיקת שומר', measure: '📈 מדידת יעד', brief: '☀️ סיכום בוקר' };
  if (m.role === 'user' && NOTE[m.via]) return `<div class="msg tnote" data-i="${i}"><span dir="auto">${NOTE[m.via]}${m.via === 'verify' || m.via === 'brief' ? '' : ': <b>' + esc(String(m.text).replace(/^[⏰🔔📈]\s*/u, '').slice(0, 160)) + '</b>'}</span></div>`;
  if (m.role === 'user' && m.via === 'thread') return `<div class="msg tnote" data-i="${i}"><span>↩ עדכון מה‑thread: <b dir="auto">${esc(String(m.text).replace(/^↩\s*/, ''))}</b></span></div>`;
  if (m.role === 'user') {
    const dl = hasDeliver(m.deliver) ? ` · ${ICON.mail.replace('<svg', '<svg width="11" height="11" style="vertical-align:-1px"')} ${esc(deliverLabel(m.deliver))}` : '';
    const firstU = a.routed && a.messages.findIndex(x => x.role === 'user') === i;
    const rp = firstU && personaOf(a.personaId);
    const routedLine = firstU ? `<div class="routed" dir="auto">✨ ${rp ? `נשלח ל${esc(rp.name)}` : 'נשלח לבוט כללי'}${a.routed.how === 'prefix' ? ' — כי פנית אליו בשם' : a.routed.why ? ` — ${esc(a.routed.why)}` : ''}</div>` : '';
    return `<div class="msg user" data-i="${i}"><div><div class="bubble" dir="auto">${esc(m.text)}</div>${routedLine}${m.learned ? `<div class="learned" dir="auto" title="נשמר כלקח בזיכרון של הבוט">🧠 למדתי: ${esc(m.learned)}</div>` : ''}${m.files?.length ? `<div class="ufiles">${m.files.map(f => `<button data-file="${esc(f.path)}" title="${esc(f.path)}">📎 ${esc(f.name)}</button>`).join('')}</div>` : ''}<div class="meta">${m.via === 'thread-start' ? '🧵 המשימה שנפתחה ב‑thread · ' : m.via === 'thread-mgr' ? '🧵 מהשיחה הראשית · ' : ''}${m.via === 'resume' ? '↻ המשך אוטומטי · ' : ''}${m.via === 'group' ? '🤝 מהקבוצה · ' : ''}${m.via === 'slack' || (i === 0 && a.source === 'slack') ? 'מסלאק · ' : ''}${m.ts ? fmtClock(m.ts) : ''}${dl}</div></div></div>`;
  }
  const isLast = i === a.messages.length - 1, running = isLast && a.status === 'running';
  // Chat layout: work (tool calls + progress notes) collapses into one quiet line; the answer is a message bubble.
  const types = m.blocks.map(b => b.type), lastToolIdx = types.lastIndexOf('tool');
  let work = '', run = [], answer = '';
  const flush = (active) => { if (run.length) { work += groupHTML(run, running, active, `${i}-${work.length}`); run = []; } };
  m.blocks.forEach((b, bi) => {
    if (b.type === 'tool' && /agent-hub__task_(plan|step)$/.test(b.name)) return; // shown as the plan checklist
    if (b.type === 'tool') { run.push(b); return; }
    if (!running && bi < lastToolIdx) return; // finished: notes hidden, tools stay one group
    flush(false);
    if (bi > lastToolIdx) answer += `<div class="md" data-b="${bi}">${md(b.text)}</div>`;
    else if (running) work += `<div class="md narr" data-b="${bi}">${md(b.text)}</div>`;
  });
  flush(true);
  const dash = m.dashboards?.length ? m.dashboards.map(dashCardHTML).join('') : '';
  const ansText = m.blocks.slice(lastToolIdx + 1).filter(b => b.type === 'text').map(b => b.text).join('\n\n');
  const key = `${a.id}:${i}`, long = !running && ansText.length > 1300 && !S.expanded.has(key);
  const pop = answer && isLast && !S.popped.has(key) && (running || Date.now() - (m.ts || 0) < 15 * 60000);
  if (answer) S.popped.add(key);
  const bub = answer ? `<div class="bub ${long ? 'long' : ''} ${pop ? 'popin' : ''}" data-key="${key}">${answer}${long ? `<button class="bub-more" data-expand="${key}">הצג הכל</button>` : ''}</div>` : '';
  const outs = running ? '' : outputsHTML(m, a);
  let tail = '';
  if (running) {
    const lastB = m.blocks.at(-1);
    const doing = lastB?.type === 'tool' && lastB.result == null ? toolName(lastB.name) : (m.blocks.length ? (lastB?.type === 'text' && lastToolIdx < m.blocks.length - 1 ? 'כותב' : 'עובד') : (m.thinking ? 'חושב' : 'מתחיל'));
    const waitingNow = pendFor(a).length > 0;
    tail = a.paused ? '<div class="typing"><span class="st-label paused">⏸ מושהה — אתה בשליטה</span></div>'
      : waitingNow ? '<div class="typing"><span class="st-label waiting">⏳ מחכה לתשובה שלך — מעל תיבת ההקלדה</span></div>'
      : `<div class="typing"><i></i><i></i><i></i><span class="shimmer">${esc(doing)}…</span></div>`;
    const lastShot = m.blocks.filter(b => b.type === 'tool' && b.image).at(-1);
    if (lastShot && !paneVisible(a)) tail += `<div class="live"><div class="cap">${ICON.globe.replace('<svg', '<svg width="13" height="13"')} מה הבוט רואה עכשיו בכרום</div><img class="shot-link" src="${esc(lastShot.image)}" alt=""></div>`;
  }
  const err = (m.error ? `<div class="errbox" dir="auto">${esc(m.error)}</div>` : '') + (m.wdog ? `<div class="wd-note" dir="auto">⏱ השומר עצר כאן: ${esc(m.wdog)}. הבוט מסכם עם מה שיש.</div>` : '');
  const hasAns = !!(answer || dash);
  const foot = !running && (m.durationMs || m.blocks.length || m.delivery) ? `<div class="msg-foot"><span class="hv">${m.ts ? fmtClock(m.ts + (m.durationMs || 0)) : ''}</span>${m.durationMs ? `<span class="hv">${fmtDur(m.durationMs)}</span>` : ''}${m.numTurns ? `<span class="hv">${m.numTurns} צעדים</span>` : ''}<span class="hv" title="${m.level ? 'נבחר אוטומטית לפי קושי המשימה' : ''}">${esc(modelLabel(m.actualModel || m.model))}${m.level ? ' · ' + ({ simple: 'משימה פשוטה', normal: 'משימה רגילה', hard: 'משימה מורכבת' }[m.level] || '') : ''}</span>${hasAns ? `<button class="hv" data-copy="${i}">${ICON.copy}העתק</button>` + fbHTML(a.id, m) : ''}${ansText.length > 1300 ? `<button class="hv" data-artopen="${i}">פתח בחלונית</button>` : ''}${isLast && a.status === 'idle' && hasAns ? `<button class="hv" data-skill title="הפוך את מה שהבוט עשה כאן למיומנות שכל הסוכנים יוכלו לחזור עליה">💡 שמור כמיומנות</button>` : ''}${deliveryHTML(m, i)}${(m.decisions || []).map(d => `<span class="dec ${d.kind === 'question' ? 'answer' : d.decision}">${d.kind === 'question' ? '💬 ענית: ' + esc(String(d.answer || '').slice(0, 40)) + (d.learned ? ` · 🧠 נשמר ${esc(d.learnedTo || '')}` : '') : (d.decision === 'allow' ? '✓ אישרת: ' : '✗ דחית: ') + esc(actionLabel(d.tool_name))}</span>`).join('')}</div>` : '';
  const p = personaOf(a.personaId);
  const av = `<div class="bot-av">${p ? personaAvatar(p, 28) : avatarHTML(null, running ? 'working' : 'idle', 28)}</div>`;
  const pl = planOf(m);
  if (!running) {
    const check = pl ? planHTML(pl, false) : didHTML(m);
    const body = (answer ? `<div class="tc-ans ${long ? 'long' : ''}" data-key="${key}">${answer}${long ? `<button class="bub-more" data-expand="${key}">הצג הכל</button>` : ''}</div>` : '') + dash;
    const card = check || body ? `<div class="turn-card ${pop ? 'popin' : ''}">${check}${body}${work ? `<div class="tc-tech">${work}</div>` : ''}</div>` : (work ? `<div class="work">${work}</div>` : '');
    return `<div class="msg bot done" data-i="${i}">${av}<div class="bot-col">${interbotHTML(m, a)}${card}${outs}${err}${foot}</div></div>`;
  }
  return `<div class="msg bot running" data-i="${i}">${av}<div class="bot-col">${planHTML(pl, true)}${interbotHTML(m, a)}${work ? `<div class="work">${work}</div>` : ''}${bub}${dash}${err}${tail}</div></div>`;
}
const TOOL_ICONS = [[/claude-in-chrome/, '🌐'], [/Gmail/, '📧'], [/Slack/, '💬'], [/Calendar/, '📅'], [/Drive|Docs|Sheets/, '📁'], [/Facebook/, '📣'], [/HubSpot/, '🧲'], [/monday/, '📋'], [/Apollo/, '🎯'], [/agent-hub__delegate|list_agents/, '🤝'], [/ask_human/, '❓'], [/show_dashboard/, '📊'], [/propose_agent/, '🧭'], [/vault/, '🔐'], [/^Bash$/, '⌨️'], [/^(Read|Grep|Glob|LS)$/, '📖'], [/^(Write|Edit|MultiEdit|NotebookEdit)$/, '✏️'], [/^Web(Search|Fetch)$/, '🔎'], [/^(Task|Agent)$/, '🤖'], [/^Skill$/, '💡'], [/^ToolSearch$/, '🧰']];
const toolIcon = n => (TOOL_ICONS.find(([re]) => re.test(n)) || [0, '⚙️'])[1];
function verbOf(n) {
  if (/claude-in-chrome/.test(n)) return '🌐 גולש בדפדפן'; if (n === 'Bash') return '⚡ מריץ פקודה בטרמינל';
  if (/^(Read|Grep|Glob|LS)$/.test(n)) return '📖 קורא קבצים'; if (WRITE_TOOLS.test(n)) return '✏️ עורך קבצים';
  if (/^Web(Search|Fetch)$/.test(n)) return '🔎 מחפש ברשת'; if (/Gmail/.test(n)) return '📧 עובד ב‑Gmail'; if (/Slack/.test(n)) return '💬 עובד בסלאק';
  if (/Calendar/.test(n)) return '📅 בודק ביומן'; if (/Drive|Sheets|Docs/.test(n)) return '📁 עובד ב‑Drive'; if (/agent-hub__delegate/.test(n)) return '🤝 מעביר לעמית';
  if (/group_assign/.test(n)) return '🤝 מעביר משימה בקבוצה'; if (/group_post/.test(n)) return '📣 מעדכן את הקבוצה'; if (/ask_teammate/.test(n)) return '🤔 מתייעץ עם עמית'; if (/agent-hub__recall/.test(n)) return '🧠 נזכר בשיחות קודמות'; if (/follow_up/.test(n)) return '🔁 קובע לעצמו מעקב'; if (/task_plan/.test(n)) return '📋 בונה תוכנית'; if (/task_step/.test(n)) return '✔️ מתקדם בתוכנית'; if (/teammate_feedback/.test(n)) return '💬 נותן משוב לעמית'; if (/propose_role_update/.test(n)) return '✏️ מציע לשפר תפקיד';
  if (/ask_human/.test(n)) return '❓ שואל אותך'; if (/teach_status/.test(n)) return '🎓 צופה בך'; if (n === 'ToolSearch') return '🧰 טוען כלים'; if (/^(Task|Agent)$/.test(n)) return '🤖 מפעיל תת‑בוט';
  if (/show_dashboard/.test(n)) return '📊 מכין דשבורד'; if (n === 'Skill') return '💡 משתמש במיומנות'; if (n.startsWith('mcp__')) return '🔌 עובד עם ' + n.split('__')[1].replace(/^claude_ai_/, '').replace(/_/g, ' ');
  return '⚙️ ' + n;
}
function groupHTML(tools, running, active, key) {
  const n = tools.length, last = tools.at(-1);
  const busy = running && active && last.result == null;
  const icons = [...new Set(tools.map(t => toolIcon(t.name)))].slice(0, 7).join('');
  const errs = tools.filter(t => t.isError).length, shots = tools.filter(t => t.image).length;
  const tech = /^(Bash|Read|Write|Edit|MultiEdit|Glob|Grep|LS|ToolSearch|NotebookEdit)$/.test(last.name); // file paths and commands mean nothing to most people
  const arg = tech ? '' : toolArg(last.name, last.input), lastTxt = [...new Set(tools.map(t => verbOf(t.name)))].slice(0, 3).join(' · ');
  const appr = tools.filter(t => t.approval).map(t => `<span class="dec ${t.approval}">${t.approval === 'allow' ? '✓' : '✗'} ${esc(actionLabel(t.name))}</span>`).join('');
  const head = busy ? `<i class="spin p"></i><span class="verb">${esc(verbOf(last.name))}…</span><span class="last" dir="auto">${esc(arg)}</span>`
    : `<span class="chev">›</span><span class="icons">${icons}</span><span style="white-space:nowrap">${n === 1 ? 'פעולה אחת' : n + ' פעולות'}</span><span class="last" dir="auto">${esc(lastTxt)}</span>`;
  return `<details class="acts-group ${busy ? 'busy' : ''}" data-g="${key}"><summary>${head}${appr}${shots ? `<span title="${shots} צילומי מסך">📷</span>` : ''}</summary><div class="inner">${tools.map(t => toolHTML(t, running)).join('')}</div></details>`;
}
/* ---- dashboards (show_dashboard): KPI tiles + up to 2 simple charts, rendered natively ---- */
const DV = ['#338ced', '#e76624', '#00a888', '#d28e05']; // categorical, dark-surface steps, fixed order
const fmtN = v => v == null ? '–' : Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : Math.abs(v) >= 1e4 ? +(v / 1e3).toFixed(Math.abs(v) >= 1e5 ? 0 : 1) + 'K' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : +v.toFixed(2) + '';
function niceStep(raw) { if (raw <= 0) return 1; const e = 10 ** Math.floor(Math.log10(raw)), f = raw / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; }
function legendHTML(c) { return c.series.length > 1 ? `<div class="dv-leg">${c.series.map((s, i) => `<span><i style="background:${DV[i]}"></i>${esc(s.name || 'סדרה ' + (i + 1))}</span>`).join('')}</div>` : ''; }
function chartHTML(c) {
  const u = c.unit || '', L = c.labels, S2 = c.series;
  if (c.type === 'hbar') {
    const s0 = S2[0], max = Math.max(...s0.values.map(v => v || 0), 0) || 1;
    return `<div class="dv-chart"><div class="dv-ct" dir="auto">${esc(c.title || '')}</div>${L.map((l, i) => `<div class="dv-hrow" title="${esc(l)}: ${fmtN(s0.values[i])}${esc(u)}"><span class="hl" dir="auto">${esc(l)}</span><span class="ht"><i style="width:${Math.max(0, (s0.values[i] || 0) / max * 100)}%;background:${DV[0]}"></i></span><span class="hv">${fmtN(s0.values[i])}${esc(u)}</span></div>`).join('')}</div>`;
  }
  // Hebrew category labels read right-to-left: mirror the x axis and put the value axis on the right
  const rtl = L.some(l => /[\u0590-\u05FF]/.test(l));
  const W = 560, H = 190, pl = rtl ? 10 : 44, pr = rtl ? 44 : 10, pt = 10, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
  const all = S2.flatMap(s => s.values).filter(v => v != null);
  const mx = Math.max(...all, 0), mn = Math.min(...all, 0), tstep = niceStep((mx - mn) / 4 || 1);
  const lo = Math.floor(mn / tstep) * tstep, hi = Math.max(Math.ceil(mx / tstep) * tstep, lo + tstep), y = v => pt + ih - (v - lo) / (hi - lo) * ih;
  const ticks = []; for (let t = lo; t <= hi + tstep / 2; t += tstep) ticks.push(+t.toFixed(10));
  const step = Math.ceil(L.length / 8);
  let g = ticks.map(t => `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" class="dv-grid"/><text x="${rtl ? W - pr + 6 : pl - 6}" y="${y(t) + 4}" class="dv-ax" text-anchor="${rtl ? 'start' : 'end'}">${fmtN(t)}</text>`).join('');
  if (c.type === 'line') {
    const x = i => rtl ? W - pr - (L.length < 2 ? iw / 2 : i / (L.length - 1) * iw) : pl + (L.length < 2 ? iw / 2 : i / (L.length - 1) * iw);
    g += L.map((l, i) => i % step ? '' : `<text x="${x(i)}" y="${H - 8}" class="dv-ax" text-anchor="middle">${esc(l)}</text>`).join('');
    S2.forEach((s, si) => {
      const pts = s.values.map((v, i) => v == null ? null : [x(i), y(v)]);
      let d = '', pen = false;
      for (const pnt of pts) { if (!pnt) { pen = false; continue; } d += (pen ? 'L' : 'M') + pnt[0].toFixed(1) + ' ' + pnt[1].toFixed(1); pen = true; }
      g += `<path d="${d}" fill="none" stroke="${DV[si]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      const li = s.values.map((v, i) => v == null ? -1 : i).filter(i => i >= 0).at(-1);
      if (li != null) g += `<circle cx="${x(li)}" cy="${y(s.values[li])}" r="4" fill="${DV[si]}" stroke="var(--panel)" stroke-width="2"/>`;
    });
    g += L.map((l, i) => `<rect x="${x(i) - iw / L.length / 2}" y="${pt}" width="${iw / L.length}" height="${ih}" class="dv-hit"><title>${esc(l)}\n${S2.map(s => `${s.name ? s.name + ': ' : ''}${fmtN(s.values[i])}${u}`).join('\n')}</title></rect>`).join('');
  } else {
    const band = iw / L.length, n = S2.length, bw = Math.min(28, (band * .7) / n);
    const cx = i => rtl ? W - pr - band * (i + .5) : pl + band * (i + .5);
    g += L.map((l, i) => i % step ? '' : `<text x="${cx(i)}" y="${H - 8}" class="dv-ax" text-anchor="middle">${esc(l)}</text>`).join('');
    L.forEach((l, i) => S2.forEach((s, si) => {
      const v = s.values[i]; if (v == null) return;
      const x0 = cx(i) - (bw * n + 2 * (n - 1)) / 2 + (rtl ? n - 1 - si : si) * (bw + 2), y0 = y(Math.max(v, 0)), h = Math.abs(y(v) - y(0)), r = Math.min(4, bw / 2, h);
      const path = v >= 0 ? `M${x0} ${y0 + h}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}H${x0 + bw - r}Q${x0 + bw} ${y0} ${x0 + bw} ${y0 + r}V${y0 + h}Z` : `M${x0} ${y(0)}H${x0 + bw}V${y(v)}H${x0}Z`;
      g += `<path d="${path}" fill="${DV[si]}"><title>${esc(l)}${s.name ? ' · ' + esc(s.name) : ''}: ${fmtN(v)}${esc(u)}</title></path>`;
    }));
    g += `<line x1="${pl}" x2="${W - pr}" y1="${y(0)}" y2="${y(0)}" class="dv-base"/>`;
  }
  return `<div class="dv-chart"><div class="dv-ct" dir="auto">${esc(c.title || '')}</div>${legendHTML(c)}<svg viewBox="0 0 ${W} ${H}" dir="ltr" role="img" aria-label="${esc(c.title || 'chart')}">${g}</svg></div>`;
}
function dashCardHTML(d) {
  const kp = d.kpis.map((k, i) => `<div class="dv-kpi${i === 0 ? ' hero' : ''}"><span class="kl" dir="auto">${esc(k.label)}</span><b dir="${/[\u0590-\u05FF]/.test(k.value) ? 'rtl' : 'ltr'}" class="${/\d/.test(k.value) && k.value.length <= 9 ? '' : 'txt'}">${esc(k.value)}</b>${k.delta ? `<span class="kd ${k.good === true ? 'good' : k.good === false ? 'bad' : ''}" dir="auto"><em dir="ltr">${/^-|^−/.test(k.delta) ? '▼' : '▲'} ${esc(k.delta.replace(/^[+\-−]/, ''))}</em> ${esc(k.vs || '')}</span>` : ''}${k.note ? `<span class="kn" dir="auto">${esc(k.note)}</span>` : ''}</div>`).join('');
  return `<div class="dv"><div class="dv-h"><b dir="auto">📊 ${esc(d.title)}</b>${d.subtitle ? `<span dir="auto">${esc(d.subtitle)}</span>` : ''}</div>${kp ? `<div class="dv-kpis">${kp}</div>` : ''}${d.charts.map(chartHTML).join('')}${d.takeaway ? `<div class="dv-take" dir="auto">${esc(d.takeaway)}</div>` : ''}</div>`;
}
const isLongText = t => t.length > 1100 || (t.match(/^#{1,3} /gm) || []).length >= 3 || (t.match(/^\|/gm) || []).length > 8;
function plainOf(t) { return String(t).replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/-{3,}/g, ' ').replace(/\s+/g, ' ').trim(); }
function artifactCardHTML(text, i, m, a) {
  const title = (text.match(/^#{1,3}\s*(.+)$/m) || [])[1] || plainOf(text).slice(0, 60);
  const words = plainOf(text).split(' ').length, tables = (text.match(/^\|.*\|\s*$/gm) || []).length ? ' · כולל טבלאות' : '';
  const firstHead = text.search(/^#{1,3} /m);
  const body = plainOf(firstHead >= 0 ? text.slice(firstHead).replace(/^#{1,3}.*$/m, '') : text);
  return `<div class="art" data-artopen="${i}" role="button" tabindex="0" title="פתח בחלונית"><div class="ai">📄</div><div class="at"><b dir="auto">${esc(plainOf(title))}</b><span class="ty">מסמך · ${words} מילים${tables}${m.savedAs ? ' · נשמר' : ''}</span><span class="ex" dir="auto">${esc(body.slice(0, 160))}</span></div>
    <div class="ab"><button class="pbtn ic" data-copy="${i}" title="העתק">⧉</button>${m.savedAs ? `<button class="pbtn ic" data-file="${esc(m.savedAs)}" title="פתח את הקובץ">↗</button>` : `<button class="pbtn ic" data-artsave="${i}" title="שמור כקובץ">⤓</button>`}<button class="pbtn ic" data-artinline="${i}" title="הצג בצ'אט">☰</button></div></div>`;
}
const WRITE_TOOLS = /^(Write|Edit|MultiEdit|NotebookEdit)$/;
function filesOf(a) { // files the agent created/edited in this task (for chips + the Files tab)
  const map = new Map();
  for (const m of a.messages) if (m.role === 'assistant') for (const b of m.blocks) if (b.type === 'tool' && WRITE_TOOLS.test(b.name) && b.input?.file_path && !b.isError) { const f = b.input.file_path; if (!map.has(f)) map.set(f, []); map.get(f).push(b); }
  return map;
}
function outputsHTML(m, a) {
  const files = [...new Set(m.blocks.filter(b => b.type === 'tool' && WRITE_TOOLS.test(b.name) && b.input?.file_path && !b.isError).map(b => b.input.file_path))];
  const text = m.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n');
  const links = [...new Set((text.match(/https?:\/\/(?:docs\.google\.com|drive\.google\.com|sheets\.google\.com|[\w-]+\.notion\.(?:so|site)|www\.notion\.so|notion\.so)\/[^\s)\]>"']+/g) || []))].slice(0, 6);
  const lbl = u => /docs\.google\.com\/spreadsheets|sheets\./.test(u) ? '📊 Google Sheets' : /docs\.google\.com\/presentation/.test(u) ? '📽 Google Slides' : /docs\.google\.com/.test(u) ? '📄 Google Docs' : /drive\.google/.test(u) ? '📁 Google Drive' : '📓 Notion';
  if (!files.length && !links.length) return '';
  return `<div class="filechips">${files.map(f => `<button data-panefile="${esc(f)}" title="${esc(f)}">${/\.(md|txt|docx?|pdf)$/i.test(f) ? '📄' : /\.(csv|xlsx?)$/i.test(f) ? '📊' : /\.(png|jpe?g|svg|gif|webp)$/i.test(f) ? '🖼' : '🧩'} ${esc(f.split('/').pop())}</button>`).join('')}${links.map(u => `<a class="linkchip" href="${esc(u)}" target="_blank" rel="noopener">${lbl(u)}</a>`).join('')}</div>`;
}
const fmtClock = t => new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
const fmtDur = ms => ms < 60000 ? Math.round(ms / 1000) + ' שנ׳' : Math.floor(ms / 60000) + ' דק׳ ' + Math.round((ms % 60000) / 1000) + ' שנ׳';

function renderAgent() {
  const a = S.current; S.view = 'agent';
  const sched = a.scheduleId && S.schedules.find(s => s.id === a.scheduleId);
  const hp = personaOf(a.personaId), hsum = S.agents.find(x => x.id === a.id) || a;
  $('#main').innerHTML = `<div class="topbar hdr">
      <button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button>
      <button class="hd-who" ${hp ? (isSimple() && isChat(a) ? 'data-binfo' : `data-gop="${hp.id}"`) : ''} title="${isSimple() && isChat(a) ? 'פרטי הבוט, המסך שלו והשגרות' : ''}">${hp ? personaAvatar(hp, 32) : avatarHTML(null, stateOfTask(hsum), 32)}<span class="hd-txt"><span class="hd-name" dir="auto">${esc(hp ? hp.name : 'בוט כללי')}${isChat(a) ? '' : `<span class="hd-task"> · ${esc(a.title.slice(0, 60))}</span>`}</span><span class="hd-status st-label ${stateOfTask(hsum)}" id="hdStatus" dir="auto">${esc(PRESENCE_LABEL[stateOfTask(hsum)] + (actText(hsum) ? ' · ' + actText(hsum) : ''))}</span></span></button>
      <span style="flex:1"></span>
      ${isChat(a) && !isSimple() ? `<button class="chip" data-profile="${hp.id}" title="תפקיד, שגרות, קבצים, נושא חדש">פרופיל</button>` : ''}
      ${a.source === 'slack' ? `<span class="chip">${ICON.slack} סלאק</span>` : ''}
      ${a.channelId && S.channels.find(c => c.id === a.channelId) ? `<button class="chip" data-gochan="${a.channelId}"># ${esc(S.channels.find(c => c.id === a.channelId).name)}</button>` : ''}
      ${sched ? `<button class="chip" id="openSched">${ICON.clock} ${esc(freqText(sched.freq))}</button>` : ''}
      ${isSimple() && isChat(a) && hp ? `<button class="chip ico binfo-btn ${S.binfo ? 'on' : ''}" data-binfo title="פרטי הבוט"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg></button>` : ''}
      <div class="hd-more"><button class="chip ico" id="hdMore" title="עוד">⋯</button><div class="hd-menu" id="hdMenu">
        ${isChat(a) && isSimple() ? `<button data-profile="${hp.id}">👤 פרופיל הבוט — תפקיד, שגרות, קבצים</button>` : ''}
        ${sched ? '' : `<button id="schedThis">${ICON.clock} לעשות את זה כל יום / כל שבוע</button>`}
        <button id="revealBtn">${ICON.folder.replace('<svg', '<svg width="14" height="14"')} פתח את התיקייה של הבוט</button>
      </div></div>
      ${hasWorkspace(a) || a.status === 'running' ? '' : '<!--'}<button class="live-pill ${computerActive(hsum) || (a.status === 'running' && hasWorkspace(a)) ? 'on' : ''} ${paneVisible(a) ? 'open' : ''}" id="paneBtn" title="סביבת העבודה של הבוט — טרמינל, דפדפן, קבצים ותוצרים"><i></i><span id="livePillTxt">${a.status === 'running' ? (a.paused ? 'מושהה' : 'פעיל במחשב') : 'סביבת עבודה'}</span></button>${hasWorkspace(a) || a.status === 'running' ? '' : '-->'}
      ${a.status === 'running' ? `<button class="stop-btn" id="stopBtn">${ICON.stop}עצור</button>` : ''}
    </div>
    ${isChat(a) ? '' : kidsHTML(a)}
    <div class="agent-body" style="position:relative">
      <div class="scroll" id="scroll">${isChat(a) ? heroHTML(a) : ''}${a.threadOf ? threadBackHTML(a) : isChat(a) ? `<div class="thread older" id="older">${olderBarHTML(a)}${S.olderHTML[a.id] || ''}</div>` : ''}<div class="thread" id="thread">${convHTML(a)}</div><div class="thread" id="agentExtra" style="padding-top:0">${agentExtraHTML(a)}</div></div>
      ${hasWorkspace(a) ? `<aside class="pane ${paneVisible(a) && S.paneSeen.has(a.id) ? 'open' : ''} ${S.paneFull ? 'full' : ''}" id="pane">${paneHTML(a)}</aside>` : ''}
    </div>
    <div class="pend-dock" id="pendDock"></div>
    ${composerHTML(false)}
    ${isSimple() && isChat(a) && hp ? `<aside class="bpanel ${S.binfo ? 'open' : ''}" id="bpanel">${S.binfo ? botPanelHTML(a) : ''}</aside>` : ''}`;
  wireComposer(); wireTop(); renderPendDock();
  $('#main').classList.toggle('bp-open', !!(S.binfo && $('#bpanel')));
  $('#hdMore')?.addEventListener('click', e => { e.stopPropagation(); $('#hdMenu').classList.toggle('open'); });
  $('#paneBtn')?.addEventListener('click', () => { if (paneVisible(a)) { S.paneClosed.add(a.id); S.paneOpened.delete(a.id); } else { S.paneClosed.delete(a.id); S.paneOpened.add(a.id); } S.paneFull = false; if (!$('#pane')) return renderAgent(); syncPane(a); });
  // smooth slide-in the first time this task's workspace appears
  if (paneVisible(a) && !S.paneSeen.has(a.id)) { S.paneSeen.add(a.id); requestAnimationFrame(() => requestAnimationFrame(() => syncPane(a))); }
  $('#stopBtn')?.addEventListener('click', () => api(`/api/agents/${a.id}/stop`, { method: 'POST' }).catch(e => toast(e.message)));
  $('#revealBtn').addEventListener('click', () => api('/api/reveal', { method: 'POST', body: { path: a.cwd } }).catch(e => toast(e.message)));
  $('#schedThis')?.addEventListener('click', () => {
    const first = a.messages.find(m => m.role === 'user');
    openSchedEditor(null, { name: a.title.replace(/^⏰\s*/, '').slice(0, 50), prompt: first?.text || '', model: a.model, effort: a.effort, permissionMode: a.permissionMode, cwd: a.cwd.startsWith(S.workspaces) ? '' : a.cwd, deliver: first?.deliver });
  });
  $('#openSched')?.addEventListener('click', () => openSchedEditor(sched));
  $('#main').classList.toggle('chat-mode', isChat(a));
  const sc = $('#scroll'); sc.scrollTop = sc.scrollHeight;
  renderList();
  if (isChat(a)) updateHero();
  // a fresh conversation still shows the last one above it (one continuous chat per bot)
  if (isChat(a) && a.messages.length <= 2 && !S.olderIds[a.id]?.length && olderConvs(a).length) loadOlder();
}
/* the bot's face, big and centered; what it does or says comes out of it in a speech bubble */
function heroHTML(a) {
  if (isSimple()) return `<div class="hero slim" id="hero"><div class="hero-in"><div class="hero-plan" id="heroPlan"></div></div></div>`;
  const p = personaOf(a.personaId), sum = S.agents.find(x => x.id === a.id) || a;
  return `<div class="hero" id="hero"><div class="hero-in"><div class="hero-face" id="heroFace" data-state="${stateOfTask(sum)}">${avatarHTML(p, stateOfTask(sum), 104)}</div><div class="hero-name" dir="auto">${esc(p.name)}</div><div class="hero-say" id="heroSay" dir="auto"></div><div class="hero-plan" id="heroPlan"></div></div></div><div class="hero-space"></div>`;
}
const lastLine = t => { const l = String(t).replace(/[#*_`>|]/g, '').split('\n').map(x => x.trim()).filter(Boolean).at(-1) || ''; return l.length > 150 ? '…' + l.slice(-150) : l; };
const firstSentence = t => { const x = String(t).replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim(); const m = x.match(/^.{12,160}?[.!?…](\s|$)/); return m ? m[0].trim() : x.length > 160 ? x.slice(0, 157) + '…' : x; };
S.heroPrev = {}; S.popped = new Set();
function heroSayText(a) {
  if (a.status === 'running') {
    if (a.paused) return '⏸ עצרתי — אתה בשליטה';
    if (pendFor(a).length) return '✋ צריך ממך משהו — ממש פה למטה';
    if (a.act?.kind === 'consult') return `🤔 רגע, בודק עם ${(a.act.names || []).join(' ו')}…`;
    const m = a.messages.at(-1);
    if (m?.role === 'assistant') {
      const lastB = m.blocks.at(-1);
      if (lastB?.type === 'text' && lastB.text.trim()) return lastLine(lastB.text);
      const pl = planOf(m), cur = pl && (pl.steps.findIndex(x => x.st === 'doing') + 1 || pl.steps.findIndex(x => x.st === 'todo') + 1);
      if (lastB?.type === 'tool' && /task_plan$/.test(lastB.name)) return '📋 בניתי תוכנית — מתחיל';
      if (lastB?.type === 'tool' && lastB.result == null && /agent-hub__(delegate|ask_teammate)$/.test(lastB.name)) { const t = findPer(lastB.input?.agent); return /delegate$/.test(lastB.name) ? `🤝 העברתי ל${t?.name || 'עמית'} — מחכה לו` : `🤔 בודק עם ${t?.name || 'הצוות'}…`; }
      if (pl && cur && lastB?.type === 'tool') return /task_step$/.test(lastB.name) ? `עובר לשלב ${cur}…` : verbOf(lastB.name) + '…'; // the step itself is on the pinned plan card
      if (lastB?.type === 'tool') return verbOf(lastB.name) + '…';
      if (m.thinking) return '🤔 חושב…';
    }
    return '🤔 רגע…';
  }
  if (S.heroSaid?.id === a.id && Date.now() - S.heroSaid.ts < 7000) return S.heroSaid.text;
  return '';
}
// The plan of a running task stays pinned under the face (live), so you never scroll to find where the bot is
function runningPlan(a) {
  if (a?.status !== 'running') return null;
  const m = a.messages.at(-1); if (m?.role !== 'assistant') return null;
  const pl = planOf(m); return pl?.steps.length ? pl : null;
}
function heroPlanHTML(pl) {
  const n = pl.steps.length, d = pl.steps.filter(x => x.st === 'done' || x.st === 'skipped').length;
  let k = pl.steps.findIndex(x => x.st === 'doing'); if (k < 0) k = pl.steps.findIndex(x => x.st === 'todo' || x.st === 'blocked');
  const open = !$('#main')?.classList.contains('hero-mini') && (S.hpOpen ?? innerHeight >= 760);
  const ic = { todo: '<i class="pl-o"></i>', doing: '<i class="spin p"></i>', done: '✓', skipped: '–', blocked: '!' };
  const head = k < 0 ? `<b>✓ כל ${n} השלבים בוצעו</b><span class="hp-cur">מסכם את התשובה…</span>` : `<b>שלב ${k + 1} מתוך ${n}</b><span class="hp-cur" dir="auto">${esc(pl.steps[k].text)}</span>`;
  return `<div class="hp${open ? ' open' : ''}"><button class="hp-h" data-hp title="${open ? 'הסתר את השלבים' : 'הצג את כל השלבים'}">📋 ${head}<span class="pl-bar"><i style="width:${Math.round(100 * d / n)}%"></i></span><span class="hp-chev">▾</span></button>
    ${open ? `<div class="hp-b">${pl.goal ? `<div class="pl-goal" dir="auto">🎯 ${esc(pl.goal)}</div>` : ''}<ol>${pl.steps.map(x => `<li class="${x.st}"><span class="pl-i">${ic[x.st] || ic.todo}</span><span dir="auto">${esc(x.text)}${x.note ? `<small dir="auto">${esc(x.note)}</small>` : ''}</span></li>`).join('')}</ol></div>` : ''}</div>`;
}
/* simple view: the bot's info panel (its screen, what it's doing, routines, watchers, reminders, goals) */
S.binfo = localStorage.getItem('binfo') === '1';
function botPanelHTML(a) {
  const p = personaOf(a.personaId); if (!p) return '';
  const sum = S.agents.find(x => x.id === a.id) || a, pr = presence(p.id);
  const shot = lastShotOf(a), ws = hasWorkspace(a);
  const sec = (t, body, extra = '') => body ? `<div class="bp-sec"><div class="bp-t"><span>${t}</span>${extra}</div>${body}</div>` : '';
  const screen = shot ? `<button class="bp-screen" data-full><img src="${shot.image}" alt=""></button><div class="bp-cap">המסך של ${esc(p.name)}${a.status === 'running' ? ' · עכשיו' : ''}</div>${ws ? '<button class="bp-link" data-bp-pane>פתח את סביבת העבודה ←</button>' : ''}`
    : `<div class="bp-empty"><span>🖥️</span>${a.status === 'running' ? 'עובד — המסך יופיע כאן כשיפתח דפדפן' : 'הבוט לא משתמש במחשב כרגע'}</div>${ws ? '<button class="bp-link" data-bp-pane>פתח את סביבת העבודה ←</button>' : ''}`;
  const kids = (sum.threads || a.threads || []).map(t => S.agents.find(x => x.id === t.id)).filter(Boolean).sort((x, y) => (y.status === 'running') - (x.status === 'running') || y.updatedAt - x.updatedAt).slice(0, 5);
  const kidRow = k => `<button class="bp-row" data-open="${k.id}"><span class="bp-ic ${k.status === 'running' ? 'live' : k.status === 'error' ? 'err' : 'ok'}">${k.status === 'running' ? '<i class="spin"></i>' : k.status === 'error' ? '!' : '✓'}</span><span class="bp-tx"><b dir="auto">${esc(k.title.replace(/^🧵\s*/, ''))}</b><small>${k.status === 'running' ? esc(actText(k) || 'עובד…') : fmtWhen(k.updatedAt)}</small></span></button>`;
  const scheds = S.schedules.filter(x => x.personaId === p.id).sort((x, y) => y.enabled - x.enabled);
  const sRow = x => `<button class="bp-row" data-bp-sched="${x.id}"><span class="bp-ic ${x.enabled ? 'ok' : ''}">${x.enabled ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>' : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/></svg>'}</span><span class="bp-tx"><b dir="auto">${esc(x.name.replace(/^[🔁⏰]\s*/u, ''))}</b><small>${x.enabled ? esc(freqText(x.freq)) : 'מושהה'}</small></span></button>`;
  const wts = (S.watchers || []).filter(w => w.personaId === p.id && w.status === 'on');
  const fus = (S.followups || []).filter(f => f.personaId === p.id && f.status === 'wait');
  const keep = wts.map(w => `<div class="bp-row static"><span class="bp-ic">🔔</span><span class="bp-tx"><b dir="auto">${esc(w.text)}</b><small>שומר · בודק כל ${w.every >= 60 ? (w.every / 60) + ' שעות' : w.every + ' דק׳'}</small></span></div>`).join('')
    + fus.map(f => `<div class="bp-row static"><span class="bp-ic">⏰</span><span class="bp-tx"><b dir="auto">${esc(f.note)}</b><small>תזכורת · ${esc(fmtWhen(f.due))}</small></span><button class="mini" data-fu-del="${f.id}" title="בטל">✕</button></div>`).join('');
  const goals = (S.goals || []).filter(g => g.status !== 'done' && (g.personaIds || []).includes(p.id)).map(g => `<div class="bp-row static"><span class="bp-ic">🎯</span><span class="bp-tx"><b dir="auto">${esc(g.text)}</b>${g.due ? `<small>עד ${esc(g.due)}</small>` : ''}</span></div>`).join('');
  return `<div class="bp-head"><button class="icon-btn" data-binfo title="סגור">✕</button></div>
  <div class="bp-who">${personaAvatar(p, 76)}<b dir="auto">${esc(p.name)}</b><span class="bp-role" dir="auto">${esc(roleLine(p))}</span><span class="st-label ${pr.state}">${PRESENCE_LABEL[pr.state]}</span>
    <div class="bp-acts"><button data-profile="${p.id}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg><span>פרופיל</span></button><button data-bp-edit="${p.id}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg><span>עריכה</span></button><button data-bp-newsched="${p.id}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5"/></svg><span>שגרה</span></button></div></div>
  ${sec('המסך', screen)}
  ${sec(kids.some(k => k.status === 'running') ? 'עובד עכשיו על' : 'משימות אחרונות', kids.map(kidRow).join(''))}
  ${sec('שגרות', scheds.map(sRow).join('') || '<div class="bp-none">אין עדיין שגרות. אפשר לבקש בשיחה: "תעשה את זה כל בוקר ב‑8".</div>', `<button class="bp-add" data-bp-newsched="${p.id}">+ הוסף</button>`)}
  ${sec('שומרים ותזכורות', keep)}
  ${sec('יעדים', goals)}`;
}
function refreshBotPanel() {
  const el = $('#bpanel'), a = S.current; if (!el || !a || !S.binfo) return;
  const html = botPanelHTML(a); if (el._html !== html) { el._html = html; const st = el.scrollTop; el.innerHTML = html; el.scrollTop = st; }
}
function toggleBotPanel() {
  S.binfo = !S.binfo; localStorage.setItem('binfo', S.binfo ? '1' : '0');
  const el = $('#bpanel'); if (!el) return;
  if (S.binfo) { el._html = null; refreshBotPanel(); }
  el.classList.toggle('open', S.binfo); $('#main').classList.toggle('bp-open', S.binfo); document.querySelectorAll('.binfo-btn').forEach(b => b.classList.toggle('on', S.binfo));
}
document.addEventListener('click', e => { if (e.target.closest('[data-sg-all]')) { S.sgAll = !S.sgAll; renderDash(); } });
document.addEventListener('click', e => {
  const t = e.target.closest('[data-binfo],[data-bp-pane],[data-bp-sched],[data-bp-newsched],[data-bp-edit]'); if (!t) return;
  e.stopPropagation();
  if (t.matches('[data-binfo]')) return toggleBotPanel();
  if (t.matches('[data-bp-pane]')) return $('#paneBtn')?.click();
  if (t.matches('[data-bp-sched]')) return openSchedEditor(S.schedules.find(x => x.id === t.dataset.bpSched));
  if (t.matches('[data-bp-newsched]')) return openSchedEditor(null, { personaId: t.dataset.bpNewsched });
  if (t.matches('[data-bp-edit]')) return openPersonaEditor(personaOf(t.dataset.bpEdit));
}, true);
function updateHeroPlan(a) {
  const el = $('#heroPlan'), main = $('#main'); if (!el || !main) return;
  const pl = runningPlan(a), html = pl ? heroPlanHTML(pl) : '';
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
  main.classList.toggle('has-plan', !!pl);
  const sp = document.querySelector('.hero-space'), hin = document.querySelector('.hero-in');
  if (sp) sp.style.height = pl && hin ? Math.max(0, hin.offsetHeight - 24) + 'px' : '';
}
addEventListener('click', e => { if (!e.target.closest?.('[data-hp]')) return; S.hpOpen = !$('#heroPlan .hp')?.classList.contains('open'); if ($('#main')?.classList.contains('hero-mini')) S.hpOpen = true; const el = $('#heroPlan'); if (el) el._html = null; updateHeroPlan(S.current); });
function updateHero() {
  refreshBotPanel();
  const a = S.current; if (!isChat(a) || S.view !== 'agent') return;
  const face = $('#heroFace'), say = $('#heroSay'); if (!face || !say) { updateHeroPlan(a); return; }
  const sum = S.agents.find(x => x.id === a.id) || a, st = stateOfTask(sum);
  const was = S.heroPrev[a.id]; S.heroPrev[a.id] = a.status;
  if (was === 'running' && a.status !== 'running') {
    const m = [...a.messages].reverse().find(x => x.role === 'assistant');
    S.heroSaid = { id: a.id, ts: Date.now(), text: a.status === 'idle' ? (firstSentence(answerOf(m || { blocks: [] })) || 'סיימתי ✓') : a.status === 'stopped' ? 'עצרתי.' : '😬 משהו השתבש' };
    setTimeout(() => { const f = $('#heroFace .bav'); if (f) faceDo(f, a.status === 'idle' ? 'x-laugh' : 'x-wow', 1500); }, 50);
    setTimeout(updateHero, 7100);
  }
  if (face.dataset.state !== st) { face.dataset.state = st; face.innerHTML = avatarHTML(personaOf(a.personaId), st, 104); }
  const txt = heroSayText(a);
  if (say.textContent !== txt) { say.textContent = txt; say.classList.remove('in'); void say.offsetWidth; }
  say.classList.toggle('in', !!txt); say.classList.toggle('busy', a.status === 'running');
  updateHeroPlan(a);
}
function heroTalk() { const f = $('#heroFace .bav'); if (!f) return; f.classList.add('x-talk'); clearTimeout(f._tk); f._tk = setTimeout(() => f.classList.remove('x-talk'), 450); }

/* one continuous chat per bot: the bot's private conversations, newest at the bottom */
const isChat = a => !!(a && a.personaId && !a.channelId && !a.parentId && personaOf(a.personaId));
const HIDDEN_SRC = ['watch', 'measure'];
const chatConvs = pid => S.agents.filter(x => x.personaId === pid && !x.channelId && !x.parentId && !x.threadOf && !['scan', 'reflect', 'thread', 'watch', 'measure', 'brief'].includes(x.source)).sort((x, y) => y.updatedAt - x.updatedAt);
const olderConvs = a => chatConvs(a.personaId).filter(x => x.id !== a.id && (x.createdAt || x.updatedAt) <= (a.createdAt || a.updatedAt));
function olderBarHTML(a) { const n = olderConvs(a).length - (S.olderIds[a.id]?.length || 0); return n > 0 ? `<button class="older-btn" data-older>▲ הודעות קודמות</button>` : (S.olderIds[a.id]?.length ? '<div class="conv-start">תחילת השיחה</div>' : ''); }
const answerOf = m => { const bl = m.blocks || [], lt = bl.map(b => b.type).lastIndexOf('tool'); return (bl.slice(lt + 1).filter(b => b.type === 'text').map(b => b.text).join('\n\n').trim() || (bl.filter(b => b.type === 'text' && b.text.trim()).at(-1)?.text || '')).trim(); };
function convHistHTML(c) {
  const p = personaOf(c.personaId);
  const rows = c.messages.map((m, i) => {
    if (m.role === 'user') return `<div class="msg user"><div><div class="bubble" dir="auto">${esc(m.text.length > 700 ? m.text.slice(0, 700) + '…' : m.text)}</div><div class="meta">${m.ts ? fmtClock(m.ts) : ''}</div></div></div>`;
    const t = answerOf(m), key = `${c.id}:${i}`, long = t.length > 1300 && !S.expanded.has(key);
    if (!t && !m.dashboards?.length) return '';
    return `<div class="msg bot done"><div class="bot-av">${p ? personaAvatar(p, 28) : ''}</div><div class="bot-col">${t ? `<div class="bub ${long ? 'long' : ''}"><div class="md">${md(t)}</div>${long ? `<button class="bub-more" data-expand="${key}">הצג הכל</button>` : ''}</div>` : ''}${(m.dashboards || []).map(dashCardHTML).join('')}</div></div>`;
  }).join('');
  return `<div class="conv-div"><span>${fmtWhen(c.createdAt || c.updatedAt)}</span></div>${rows}`;
}
async function loadOlder() {
  const a = S.current; if (!isChat(a)) return;
  const ids = S.olderIds[a.id] ||= [];
  const next = olderConvs(a).find(x => !ids.includes(x.id)); if (!next) return;
  try {
    const full = (await api('/api/agents/' + next.id)).agent;
    if (S.current?.id !== a.id) return;
    ids.push(next.id);
    S.olderHTML[a.id] = convHistHTML(full) + (S.olderHTML[a.id] || '');
    const el = $('#older'), sc = $('#scroll'); if (!el || !sc) return;
    const h0 = sc.scrollHeight, top0 = sc.scrollTop;
    el.innerHTML = olderBarHTML(a) + S.olderHTML[a.id];
    sc.scrollTop = top0 + (sc.scrollHeight - h0);
  } catch (e) { toast(e.message); }
}
function openBotChat(pid) {
  $('#app').classList.remove('nav');
  const last = chatConvs(pid)[0];
  if (last) openAgent(last.id); else renderPersona(pid);
}
/* the agent's "computer": live browser screenshots + takeover */
function lastShotOf(a) { for (let i = a.messages.length - 1; i >= 0; i--) { const m = a.messages[i]; if (m.role !== 'assistant') continue; const t = m.blocks.filter(b => b.type === 'tool' && b.image).at(-1); if (t) return t; } return null; }
const hasScreen = a => !!lastShotOf(a);
// Adaptive split-pane: opens by itself when the agent browses, writes files or produces a document.
function bashOf(a) { const out = []; for (const m of a.messages) if (m.role === 'assistant') for (const b of m.blocks) if (b.type === 'tool' && b.name === 'Bash') out.push(b); return out; }
const hasWorkspace = a => !!(lastShotOf(a) || filesOf(a).size || bashOf(a).length || (S.paneDoc && S.paneDoc.id === a.id) || (a.chrome && a.status === 'running'));
function syncPane(a) {
  const el = $('#pane'); if (!el) return;
  el.classList.toggle('open', paneVisible(a)); el.classList.toggle('full', !!S.paneFull);
  $('#paneBtn')?.classList.toggle('open', paneVisible(a));
}
const paneVisible = a => hasWorkspace(a) && !S.paneClosed.has(a.id) && (S.paneOpened.has(a.id) || (a.status === 'running' && !!(lastShotOf(a) || filesOf(a).size)));
function compPillHTML(a) { const sum = S.agents.find(x => x.id === a.id) || a; return computerActive(sum) ? `<span class="comp-pill" title="${esc(actText(sum))}"><i></i>המחשב של הבוט פעיל</span>` : ''; }
function lastKind(a) { // which part of the workspace changed most recently
  for (let i = a.messages.length - 1; i >= 0; i--) { const m = a.messages[i]; if (m.role !== 'assistant') continue; for (let j = m.blocks.length - 1; j >= 0; j--) { const b = m.blocks[j]; if (b.type !== 'tool') continue; if (b.image || /claude-in-chrome/.test(b.name)) return 'browser'; if (WRITE_TOOLS.test(b.name) && b.input?.file_path) return 'files'; if (b.name === 'Bash') return 'terminal'; } }
  return null;
}
function paneTab(a) {
  const want = S.paneTab[a.id];
  const avail = { browser: !!(lastShotOf(a) || a.chrome), files: filesOf(a).size > 0, terminal: bashOf(a).length > 0, doc: !!(S.paneDoc && S.paneDoc.id === a.id) };
  if (want && avail[want] && !(a.status === 'running' && S.paneAuto[a.id] !== false && lastKind(a) && lastKind(a) !== want)) return want;
  return (a.status === 'running' && lastKind(a)) || (avail.doc ? 'doc' : avail.browser ? 'browser' : avail.files ? 'files' : 'terminal');
}
const deskTime = () => { const h = new Date().getHours(); return h >= 7 && h < 17 ? 'day' : h >= 17 && h < 20 ? 'dusk' : 'night'; };
function lastUrlOf(a) { for (let i = a.messages.length - 1; i >= 0; i--) { const m = a.messages[i]; if (m.role !== 'assistant') continue; for (let j = m.blocks.length - 1; j >= 0; j--) { const b = m.blocks[j]; if (b.type === 'tool' && b.input) { const u = b.input.url || (b.input.actions || []).map(x => x.input?.url).filter(Boolean).pop(); if (u) return u; } } } return ''; }
function paneHTML(a) {
  const live = a.status === 'running', sum = S.agents.find(x => x.id === a.id) || a, tab = paneTab(a), files = filesOf(a), cmds = bashOf(a);
  const tabs = [['terminal', '⚡ טרמינל', cmds.length], ['browser', '🌐 דפדפן', lastShotOf(a) || a.chrome], ['files', `✏️ קבצים${files.size ? ' · ' + files.size : ''}`, files.size], ['doc', '📄 תוצר', S.paneDoc && S.paneDoc.id === a.id]].filter(t => t[2]);
  let content = '';
  if (tab === 'terminal') {
    content = `<div class="term">${cmds.slice(-40).map(b => `<div class="tl"><span class="pr">$</span> ${esc(b.input?.command || '')}</div>${b.result != null ? `<div class="to ${b.isError ? 'err' : ''}">${esc(String(b.result).slice(-3000))}</div>` : live ? '<div class="to"><i class="spin p"></i></div>' : ''}`).join('')}</div>`;
  } else if (tab === 'browser') {
    const shot = lastShotOf(a);
    content = `<div class="desk ${deskTime()}" title="המחשב של הבוט — הטפט משתנה לפי שעות היום">${shot ? `<div class="win"><div class="bar"><i></i><i></i><i></i><span>${esc(lastUrlOf(a) || 'Chrome')}</span></div><img class="shot-link" src="${esc(shot.image)}" alt=""></div>` : '<div class="empty" style="color:#556;padding:40px 10px">כשהבוט יגלוש, תראה כאן את הדפדפן שלו בזמן אמת.</div>'}</div>`;
  } else if (tab === 'files') {
    const list = [...files.keys()], sel = files.has(S.paneFile[a.id]) ? S.paneFile[a.id] : list.at(-1);
    const ops = files.get(sel) || [];
    const view = ops.map(o => o.name === 'Write' ? esc(String(o.input.content || '').slice(0, 40000))
      : (o.input.edits || [o.input]).map(e => `<span class="del">${esc(String(e.old_string || '').slice(0, 4000))}</span><span class="add">${esc(String(e.new_string || '').slice(0, 4000))}</span>`).join('\n')).join('\n\n──────\n\n');
    content = `<div class="filechips">${list.map(f => `<button data-panefile="${esc(f)}" class="${f === sel ? 'sel' : ''}">${esc(f.split('/').pop())}</button>`).join('')}</div><div class="code-view">${view || '—'}</div>`;
  } else {
    const m = a.messages[S.paneDoc.i], text = m ? finalTextOf(m) : '';
    content = `<div class="doc-view"><div class="md">${md(text)}</div></div>`;
  }
  // top control bar: Mode A = live controls, Mode B = artifact actions
  const ctrls = tab === 'doc'
    ? `<button class="pbtn" data-copy="${S.paneDoc.i}">העתק</button>${a.messages[S.paneDoc.i]?.savedAs ? `<button class="pbtn" data-file="${esc(a.messages[S.paneDoc.i].savedAs)}">פתח בתיקייה</button>` : `<button class="pbtn" data-artsave="${S.paneDoc.i}">שמור כקובץ</button>`}`
    : tab === 'files' ? `<button class="pbtn" data-file="${esc(([...files.keys()].includes(S.paneFile[a.id]) ? S.paneFile[a.id] : [...files.keys()].at(-1)) || '')}">פתח מקומית</button>`
    : live ? (a.paused ? `<button class="pbtn go" data-resume>החזר שליטה לבוט</button>` : `<button class="pbtn" data-pause>השהה בוט</button><button class="pbtn pur" data-takeover>השתלט / פתח מקומית</button>`) : '';
  return `<div class="pane-h"><div class="ptabs">${tabs.map(([k, l]) => `<button data-panetab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><span style="flex:1"></span>${ctrls}<button class="pbtn ic" data-panefull title="${S.paneFull ? 'צמצם' : 'מסך מלא'}">${S.paneFull ? '⤡' : '⤢'}</button><button class="pbtn ic" data-paneclose title="סגור">✕</button></div>
    ${live && tab !== 'doc' ? `<div class="now-bar ${a.paused ? 'paused' : ''}"><i></i><span dir="auto">${esc(a.paused ? 'מושהה — אתה בשליטה' : actText(sum) || 'עובד…')}</span></div>` : ''}
    <div class="screen">${content}</div>`;
}
const finalTextOf = m => m.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n');
function renderPane() {
  const a = S.current; if (!a || S.view !== 'agent') return;
  const el = $('#pane');
  if (!el && hasWorkspace(a)) return renderAgent(); // the workspace just appeared → slide it open
  if (!el && !hasWorkspace(a)) return;
  if (el) { const sc = el.querySelector('.screen'), st = sc?.scrollTop, atEnd = sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 60; el.innerHTML = paneHTML(a); const n = el.querySelector('.screen'); if (n) n.scrollTop = atEnd ? n.scrollHeight : st || 0; syncPane(a); }
  updateHero();
  const sum = S.agents.find(x => x.id === a.id) || a, st2 = stateOfTask(sum);
  const hs = $('#hdStatus'); if (hs) { hs.className = 'hd-status st-label ' + st2; hs.textContent = PRESENCE_LABEL[st2] + (actText(sum) ? ' · ' + actText(sum) : ''); }
  const lp = $('#paneBtn'); if (lp) { lp.classList.toggle('on', computerActive(sum) || (a.status === 'running' && hasWorkspace(a))); const t = $('#livePillTxt'); if (t) t.textContent = a.status === 'running' ? (a.paused ? 'מושהה' : 'פעיל במחשב') : 'סביבת עבודה'; }
}
/* ---- threads: tasks the bot's manager opened inside this chat ---- */
function convHTML(a) {
  const th = [...(a.threads || [])].sort((x, y) => x.ts - y.ts); let k = 0, out = '';
  let lastDay = null;
  a.messages.forEach((m, i) => {
    const day = m.ts ? new Date(m.ts).toDateString() : lastDay;
    if (day && day !== lastDay && isSimple()) { const d = new Date(m.ts), diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(m.ts).setHours(0, 0, 0, 0)) / 864e5); out += `<div class="daysep"><span>${diff === 0 ? 'היום' : diff === 1 ? 'אתמול' : d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' })}</span></div>`; }
    lastDay = day;
    out += msgHTML(m, i, a);
    const next = a.messages[i + 1]?.ts ?? Infinity;
    while (k < th.length && th[k].ts < next) out += threadCardHTML(th[k++].id);
  });
  while (k < th.length) out += threadCardHTML(th[k++].id);
  return out;
}
function threadCardHTML(id) {
  const t = S.agents.find(x => x.id === id); if (!t) return '';
  const p = personaOf(t.personaId), title = String(t.title || '').replace(/^🧵\s*/, '');
  const ask = S.pending.find(x => x.agentId === id);
  const st = t.status === 'running' ? (ask ? 'waiting' : 'working') : t.status === 'idle' ? 'done' : t.status;
  const line = st === 'working' ? `<i class="spin"></i> ${esc(actText(t) || 'עובד…')}` : st === 'waiting' ? `❓ ${esc(ask.kind === 'question' ? ask.question : 'מחכה לאישור שלך')}` : st === 'done' ? esc(t.preview || 'סיים') : st === 'stopped' ? 'נעצר' : `⚠️ ${esc(t.preview || 'נתקע')}`;
  const badge = { working: 'עובד', waiting: 'מחכה לך', done: '✓ הושלם', stopped: 'נעצר', error: 'נתקע' }[st] || st;
  return `<div class="tcard ${st}" id="tc-${id}" data-open="${id}" role="button" tabindex="0"><div class="tc-h">${p ? personaAvatar(p, 20) : '🧵'}<b dir="auto">🧵 ${esc(title)}</b><span class="tc-b ${st}">${badge}</span></div><div class="tc-l" dir="auto">${line}</div><div class="tc-f">${t.turns > 1 ? `${t.turns} הודעות · ` : ''}פתח את ה‑thread ←</div></div>`;
}
function threadBackHTML(a) {
  const main = S.agents.find(x => x.id === a.threadOf), p = personaOf(a.personaId);
  return `<div class="thread" style="padding-bottom:0"><div class="tback"><button class="chip" data-open="${a.threadOf}" ${main ? '' : 'disabled'}>→ חזרה לשיחה הראשית${p ? ' עם ' + esc(p.name) : ''}</button><span>🧵 thread — משימה אחת. אפשר לדבר כאן ישירות עם מי שעובד עליה; התוצאה חוזרת לשיחה הראשית.</span></div></div>`;
}
function refreshThreadCards(a) {
  const th = $('#thread'); if (!th || !a) return;
  for (const x of a.threads || []) {
    const el = $('#tc-' + x.id), html = threadCardHTML(x.id);
    if (el) el.outerHTML = html; else if (html) th.insertAdjacentHTML('beforeend', html);
  }
}
function kidsHTML(a) {
  const kids = S.agents.filter(x => x.parentId === a.id);
  const parent = a.parentId && S.agents.find(x => x.id === a.parentId);
  if (!kids.length && !parent) return '';
  return `<div class="thread" style="padding-top:0;padding-bottom:0"><div class="kids">${parent ? `<button class="chip" data-open="${parent.id}">↩ הועבר מ: ${esc(parent.title.slice(0, 40))}</button>` : ''}${kids.map(k => { const p = personaOf(k.personaId); return `<button class="chip" data-open="${k.id}"><span class="dot ${k.status}"></span>🤝 ${p ? esc(p.name) : 'בוט'}: ${esc(k.title.replace(/^↪\s*/, '').slice(0, 36))}</button>`; }).join('')}</div></div>`;
}
// The big face shrinks to a small strip when space is short (a request box is open, or a small window), so messages are never hidden behind it
function heroFit() { const m = $('#main'); if (!m) return; m.classList.toggle('hero-mini', !!$('#pendDock.on') || innerHeight < 640); }
addEventListener('resize', () => heroFit());
// Requests that belong in this chat: this conversation, tasks it handed off, and (in a bot chat) any private conversation with that bot
function pendFor(a) {
  return S.pending.filter(p => { if (p.agentId === a.id) return true; const x = S.agents.find(y => y.id === p.agentId); if (!x) return false; return x.parentId === a.id || (isChat(a) && x.personaId === a.personaId && !x.channelId); });
}
// Skip a re-render only while the user is typing into a request that is still open. Once it's answered (or the focus is just on a button), redraw so the box closes.
function typingInPending(sel) {
  const el = document.activeElement; if (!el?.closest?.(sel)) return false;
  if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
  const id = el.closest('[data-pend]')?.dataset.pend;
  return !id || S.pending.some(x => x.id === id);
}
function renderPendDock() {
  const el = $('#pendDock'); if (!el || !S.current) return;
  if (typingInPending('#pendDock')) return; // don't wipe what the user is typing
  const list = pendFor(S.current), ids = list.map(x => x.id).join(',');
  if (el.dataset.ids === ids) return;
  const isNew = list.some(x => !(el.dataset.ids || '').split(',').includes(x.id));
  el.dataset.ids = ids;
  el.innerHTML = list.length ? `<div class="pd-h">✋ ${list.length === 1 ? 'צריך ממך משהו כדי להמשיך' : `${list.length} דברים מחכים לך`}</div>${list.map(pendingCardHTML).join('')}` : '';
  el.classList.toggle('on', !!list.length);
  heroFit();
  const ta = $('#input'), askQ = list.some(x => x.kind === 'question');
  if (ta) { if (askQ) { ta.dataset.ph ||= ta.placeholder; ta.placeholder = 'כתוב כאן את התשובה שלך לבוט…'; } else if (ta.dataset.ph) { ta.placeholder = ta.dataset.ph; delete ta.dataset.ph; } }
  if (isNew && list.length) { el.classList.remove('popin'); void el.offsetWidth; el.classList.add('popin'); try { faceDo?.(document.querySelector('#heroFace .bav'), 'x-wow', 1200); } catch {} }
}
function agentExtraHTML(a) {
  const pend = '';
  const tk = a.paused ? `<div class="takeover-bar">⏸ <span>הבוט מושהה ואתה בשליטה בכרום. סיים את מה שצריך (למשל אימות דו‑שלבי) ואז החזר לו את המושכות.</span><span class="sp"></span><button class="approve" data-resume>החזר שליטה</button></div>` : '';
  const teachBar = a.teach && a.status === 'running' ? `<div class="teach-bar"><h4>🎓 מצב לימוד — ${esc(personaOf(a.personaId)?.name || 'הבוט')} צופה בך</h4>
      <p>עבור לכרום ובצע את התהליך בטאב שהבוט פתח (בקבוצת הטאבים שלו), צעד אחר צעד. אפשר לכתוב כאן הערות תוך כדי ("עכשיו אני מסנן לפי השבוע האחרון"). כשתסיים — לחץ "סיימתי".${a.teachNotes ? ` · ${a.teachNotes} הערות נשלחו` : ''}</p>
      <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap"><input class="inp" id="teachNote" dir="auto" placeholder="הערה לבוט…" style="flex:1;min-width:200px"><button class="ghost" data-teachnote>שלח הערה</button><button class="ghost" data-focuschrome>🌐 עבור לכרום</button><button class="approve" data-teachdone ${a.teachDone ? 'disabled' : ''}>${a.teachDone ? 'מסכם…' : 'סיימתי ✓'}</button></div></div>` : '';
  const queued = (a.queue || []).map((q, i) => q.via === 'thread' ? `<div class="msg tnote"><span>⏳ עדכון מה‑thread "${esc(String(q.display || '').replace(/^↩\s*/, ''))}" ממתין — ייכנס כשאסיים לענות</span></div>` : `<div class="msg user"><div><div class="bubble" dir="auto" style="opacity:.55">${esc(q.prompt.length > 600 ? q.prompt.slice(0, 600) + '…' : q.prompt)}</div><div class="meta">⏳ בתור — יישלח כשהבוט יסיים את מה שהוא עושה${a.status === 'running' ? ` · <button class="linkbtn" data-par-q="${i}" title="פותח שיחה נפרדת עם אותו בוט ומתחיל עכשיו, בלי לחכות">⚡ לא קשור? תתחיל עכשיו במקביל</button>` : ''}</div></div></div>`).join('');
  const fu = (S.followups || []).filter(f => f.status === 'wait' && (f.agentId === a.id || (a.threads || []).some(t => t.id === f.agentId))).sort((x, y) => x.due - y.due);
  const wa = (S.watchers || []).filter(w => w.status === 'on' && w.originId === a.id);
  const chips = fu.length || wa.length ? `<div class="fu-row">${fu.map(f => `<span class="fu-chip" title="${esc(f.note)}">⏰ ${esc(fmtNext(f.due))}: <span dir="auto">${esc(f.note.slice(0, 60))}</span><button class="x" data-fu-del="${f.id}" title="בטל תזכורת">✕</button></span>`).join('')}${wa.map(w => `<span class="fu-chip" title="${esc(w.how || '')}">🔔 שומר: <span dir="auto">${esc(w.text.slice(0, 60))}</span>${w.last ? ` · ${esc(fmtWhen(w.last.ts))}` : ''}</span>`).join('')}</div>` : '';
  return teachBar + tk + pend + queued + chips;
}
function renderAgentExtra() { const el = $('#agentExtra'); if (el && S.current) { if (typingInPending('#agentExtra')) return; const was = nearBottom(); el.innerHTML = agentExtraHTML(S.current); stick(was); } }

function nearBottom() { const sc = $('#scroll'); return !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160; }
function stick(was) { if (was) { const sc = $('#scroll'); if (sc) sc.scrollTop = sc.scrollHeight; } }
function updateMsg(i) {
  const a = S.current; const th = $('#thread'); if (!th) return;
  const was = nearBottom();
  const old = th.querySelector(`.msg[data-i="${i}"]`);
  const openTools = old ? [...old.querySelectorAll('details')].map(d => d.open) : [];
  const html = msgHTML(a.messages[i], i, a);
  if (old) old.outerHTML = html; else th.insertAdjacentHTML('beforeend', html);
  th.querySelector(`.msg[data-i="${i}"]`)?.querySelectorAll('details').forEach((d, k) => { if (openTools[k]) d.open = true; });
  stick(was);
}
const pendingText = new Map();
function scheduleTextRender(i) {
  if (pendingText.has(i)) return;
  pendingText.set(i, requestAnimationFrame(() => {
    pendingText.delete(i);
    const a = S.current; if (!a) return;
    const m = a.messages[i]; const bi = m.blocks.length - 1;
    const el = $(`#thread .msg[data-i="${i}"] .md[data-b="${bi}"]`);
    if (!el) return updateMsg(i);
    const was = nearBottom(); el.innerHTML = md(m.blocks[bi].text); stick(was);
    if (isChat(a)) { heroTalk(); updateHero(); }
  }));
}
// v1.30 work diary: what the bot remembers doing lately (it reads the same list before every task)
function diaryHTML(list) {
  if (!(list || []).length) return '';
  const st = { done: '✅', partial: '⏸️', stopped: '⏸️', error: '⚠️' };
  return `<div class="pb-list"><div class="st-label" style="margin:12px 0 6px">🗒️ יומן עבודה — מה הוא זוכר שעשה לאחרונה (הוא קורא את זה לפני כל משימה, וכך יודע להמשיך מאיפה שעצרתם)</div>${list.map(x => `<button class="trow diary-row" ${S.agents.some(y => y.id === x.agentId) ? `data-open="${x.agentId}"` : ''} title="${esc(x.out || '')}"><span>${st[x.status] || '•'}</span><span class="tt" dir="auto">${esc(x.req)}${x.out ? `<span class="diary-out" dir="auto">${esc(x.out.slice(0, 120))}</span>` : ''}</span><span class="tm">${fmtWhen(x.ts)}</span></button>`).join('')}</div>`;
}
async function openAgent(id, preset) {
  $('#app').classList.remove('nav');
  try {
    const a = preset && preset.messages ? preset : (await api('/api/agents/' + id)).agent;
    if (S.current?.id !== a.id) S.turnDeliver = { email: '', slack: '' };
    S.current = a; if (a.personaId) markSeen('p:' + a.personaId); renderAgent(); history.replaceState(null, '', '#' + id);
  } catch (e) { toast(e.message); renderHome(); }
}
function upsertSummary(sum) {
  const i = S.agents.findIndex(x => x.id === sum.id);
  const s = { ...sum }; delete s.messages;
  if (i >= 0) S.agents[i] = { ...S.agents[i], ...s }; else S.agents.unshift(s);
  S.agents.sort((x, y) => (y.status === 'running') - (x.status === 'running') || y.updatedAt - x.updatedAt);
}

/* ---------------- schedules ---------------- */
const TEMPLATES = [
  { name: 'תדריך בוקר', desc: 'כל בוקר א׳–ה׳ ב‑08:30 · מה הצוות עשה ומה ממתין לך · בסלאק', prompt: 'הכן לי תדריך בוקר קצר. השתמש ב‑hub_activity (24 שעות אחורה) ובנה: 1) מה הסוכנים סיימו (שורה לכל משימה עם התוצאה העיקרית), 2) מה ממתין לאישור או לתשובה שלי, 3) מה נכשל או נתקע ומה מומלץ לעשות. קצר, בעברית, עם אימוג׳י לכל סעיף.', freq: { type: 'daily', time: '08:30', days: [0, 1, 2, 3, 4] }, deliver: { email: '', slack: 'me' } },
  { name: 'סיכום מיילים בוקר', desc: 'כל בוקר א׳–ה׳ ב‑08:00 · נשלח אליך במייל', prompt: 'עבור על המיילים שהגיעו אליי ב‑Gmail ב‑24 השעות האחרונות (בלי פרסומות וניוזלטרים). סכם את החשובים: מי שלח, מה מבקשים, ומה דורש ממני פעולה היום. בסוף — רשימת משימות קצרה לפי סדר דחיפות.', freq: { type: 'daily', time: '08:00', days: [0, 1, 2, 3, 4] }, deliver: { email: '@me', slack: '' } },
  { name: 'תדריך יומן', desc: 'כל בוקר א׳–ה׳ ב‑07:45 · נשלח אליך בסלאק', prompt: 'בדוק ב‑Google Calendar את הפגישות שלי להיום. לכל פגישה: שעה, משתתפים, ההקשר (חפש מיילים והודעות סלאק רלוונטיים מהשבוע האחרון) ומה כדאי שאכין מראש.', freq: { type: 'daily', time: '07:45', days: [0, 1, 2, 3, 4] }, deliver: { email: '', slack: 'me' } },
  { name: 'סיכום סלאק סוף יום', desc: 'כל יום א׳–ה׳ ב‑17:30 · נשלח אליך במייל', prompt: 'סכם את השיחות החשובות מהיום בערוצי הסלאק שלי: החלטות שהתקבלו, שאלות שמחכות לתשובה ממני, אזכורים שלי, ודברים שדורשים מעקב מחר.', freq: { type: 'daily', time: '17:30', days: [0, 1, 2, 3, 4] }, deliver: { email: '@me', slack: '' } },
];
TEMPLATES.push(
  { name: '⚡ מייל חשוב → טיוטת תשובה', desc: 'כשמגיע מייל חשוב · סיכום + טיוטה ב‑Gmail (לא נשלח)', prompt: 'הגיע מייל חדש (הפרטים למטה). קרא אותו במלואו, סכם בשורה מה מבקשים ממני, וכתוב טיוטת תשובה קצרה ב‑Gmail (create_draft — לא לשלוח). אם זה לא דורש תשובה — רק סכם.', freq: { type: 'event', source: 'email', query: 'is:important', everyMinutes: 10 }, deliver: { email: '', slack: '' } },
  { name: '⚡ קובץ חדש בהורדות → סיכום', desc: 'כל קובץ PDF/מסמך שנכנס להורדות · סיכום קצר', prompt: 'נכנס קובץ חדש לתיקייה (הנתיב למטה). אם זה מסמך (PDF, Word, Excel, CSV) — קרא אותו וסכם ב‑5 נקודות מה יש בו ומה דורש פעולה ממני. אם זה סוג קובץ אחר — רק כתוב מה הוא.', freq: { type: 'event', source: 'folder', folder: '~/Downloads' }, deliver: { email: '', slack: '' } },
);
function histHTML(s) {
  const trig = { schedule: '⏰ לפי לוח זמנים', manual: '▶︎ ידני', test: '🧪 בדיקה', event: '⚡ אירוע' };
  return `<div class="hist">${(s.history || []).map(h => `<div class="hr" ${h.agentId ? `data-open="${h.agentId}" style="cursor:pointer"` : ''}><span class="dot ${h.status === 'missed' ? 'stopped' : h.status}"></span><span style="white-space:nowrap">${fmtWhen(h.startedAt || h.scheduledAt)}</span><span class="st-label">${trig[h.trigger] || ''}</span>${h.durationMs ? `<span class="st-label">${fmtDur(h.durationMs)}</span>` : ''}${h.delayMs > 120000 ? `<span class="st-label waiting">איחור ${fmtDur(h.delayMs)}</span>` : ''}${h.event ? `<span class="st-label" dir="auto" style="max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(h.event)}">${esc(h.event)}</span>` : ''}${h.status === 'idle' ? `<span class="r" dir="auto">${esc(h.result || '')}</span>` : `<span class="e" dir="auto">${esc(h.status === 'missed' ? h.error : h.status === 'running' ? 'רץ עכשיו…' : h.error || 'נכשל')}</span>`}</div>`).join('')}</div>`;
}
const hookUrl = s => `${location.origin}/api/hooks/${s.id}?t=${s.hookToken}`;
/* ---- one board for all the work ---- */
function boardItems() {
  const since = Date.now() - 48 * 3600e3;
  return S.agents.filter(a => !HIDDEN_SRC.includes(a.source) && !['scan', 'reflect'].includes(a.source) && !a.member && !(a.threads || []).length && (a.status === 'running' || a.updatedAt >= since));
}
function boardCardHTML(a) {
  const p = personaOf(a.personaId), ask = S.pending.find(x => x.agentId === a.id);
  const line = a.status === 'running' ? (ask ? '❓ ' + (ask.kind === 'question' ? ask.question : 'מחכה לאישור שלך') : actText(a) || 'עובד…') : (a.preview || '');
  const src = a.threadOf ? '🧵 thread' : a.scheduleId ? '⏰ שגרה' : a.parentId ? '🤝 הועבר' : a.source === 'slack-task' ? '📋 מסלאק' : a.source === 'brief' ? '☀️' : a.source === 'slack' ? '💬 סלאק' : '';
  return `<button class="bcard" data-open="${a.id}">${p ? personaAvatar(p, 22) : '<span class="em">🤖</span>'}<span class="bc-b"><span class="bc-t" dir="auto">${esc(String(a.title || '').replace(/^🧵\s*/, ''))}</span><span class="bc-l" dir="auto">${a.status === 'running' && !ask ? '<i class="spin"></i> ' : ''}${esc(line.slice(0, 140))}</span><span class="bc-m">${p ? esc(p.name) : 'בוט כללי'}${src ? ' · ' + src : ''} · ${fmtWhen(a.updatedAt)}</span></span></button>`;
}
function renderBoard() {
  S.view = 'board'; S.current = null;
  const items = boardItems().filter(a => !S.boardP || a.personaId === S.boardP);
  const waiting = items.filter(a => S.pending.some(x => x.agentId === a.id));
  const running = items.filter(a => a.status === 'running' && !waiting.includes(a));
  const done = items.filter(a => a.status === 'idle' && !waiting.includes(a)).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 40);
  const bad = items.filter(a => ['error', 'stopped'].includes(a.status)).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 20);
  const col = (t, cls, list, empty) => `<div class="bcol ${cls}"><div class="bcol-h"><b>${t}</b><span>${list.length}</span></div>${list.map(boardCardHTML).join('') || `<div class="bempty">${empty}</div>`}</div>`;
  const ps = [...new Set(boardItems().map(a => a.personaId).filter(Boolean))].map(personaOf).filter(Boolean);
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button><div class="title"></div></div>
  <div class="scroll"><div class="page wide">
    <div class="page-head"><h2>🗂️ לוח משימות</h2><span class="st-label">כל מה שהצוות עושה, ב‑48 השעות האחרונות</span></div>
    <div class="bfilter"><button class="chip ${!S.boardP ? 'on' : ''}" data-boardp="">כולם</button>${ps.map(p => `<button class="chip ${S.boardP === p.id ? 'on' : ''}" data-boardp="${p.id}">${personaAvatar(p, 16)} ${esc(p.name)}</button>`).join('')}</div>
    <div class="board">${col('✋ מחכה לך', 'wait', waiting, 'שום דבר לא מחכה לך')}${col('⚙️ בעבודה', 'run', running, 'אף אחד לא עובד כרגע')}${col('✓ הושלם', 'done', done, 'עוד לא הושלם כלום')}${bad.length ? col('⚠️ נתקע / נעצר', 'bad', bad, '') : ''}</div>
  </div></div>`;
  wireTop(); renderList();
  history.replaceState(null, '', '#board');
}
function watchersHTML() {
  const ws = (S.watchers || []).slice().sort((x, y) => (x.status === 'on' ? 0 : 1) - (y.status === 'on' ? 0 : 1) || y.createdAt - x.createdAt);
  const st = w => w.status === 'on' ? `בודק כל ${w.every >= 60 ? (w.every / 60) + ' שעות' : w.every + ' דק׳'}` : w.status === 'paused' ? 'מושהה' : w.status === 'fired' ? '✓ הופעל' : 'הסתיים';
  return `<div class="section-t" style="margin-top:22px">🔔 שומרים</div>
  <div class="hint-line" style="text-align:start;margin:0 0 10px">שומר = בוט שבודק משהו ברקע ומעדכן אותך רק כשזה קורה. מבקשים מבוט בשיחה: "תגיד לי כשלירון עונה" / "תתריע אם ה‑CPA עובר 50".</div>
  ${ws.map(w => { const p = personaOf(w.personaId); return `<div class="wcard ${w.status}"><div class="wc-h">${p ? personaAvatar(p, 20) : '🔔'}<b dir="auto">${esc(w.text)}</b><span class="tc-b ${w.status === 'fired' ? 'done' : w.status === 'on' ? '' : 'stopped'}">${st(w)}</span></div>
    ${w.how ? `<div class="wc-l" dir="auto">איך: ${esc(w.how)}</div>` : ''}
    ${w.last ? `<div class="wc-l" dir="auto">${w.last.triggered ? '🔔' : '·'} בדיקה אחרונה ${esc(fmtWhen(w.last.ts))}: ${esc(w.last.summary)}</div>` : '<div class="wc-l">עוד לא נבדק</div>'}
    <div class="wc-a">${w.originId && S.agents.some(a => a.id === w.originId) ? `<button class="mini ghost" data-open="${w.originId}">לשיחה</button>` : ''}<button class="mini ghost" data-w-act="check" data-w="${w.id}">בדוק עכשיו</button>${w.status === 'on' ? `<button class="mini ghost" data-w-act="pause" data-w="${w.id}">השהה</button>` : `<button class="mini ghost" data-w-act="resume" data-w="${w.id}">הפעל שוב</button>`}<button class="mini ghost" data-w-del="${w.id}">✕</button></div></div>`; }).join('') || '<div class="empty" style="padding:18px">עוד אין שומרים.</div>'}`;
}
function renderSchedules() {
  S.view = 'schedules'; S.current = null;
  const list = S.schedules.slice().sort((x, y) => (y.enabled - x.enabled) || ((x.nextRunAt || 9e15) - (y.nextRunAt || 9e15)));
  const runStatus = s => { const a = s.lastAgentId && S.agents.find(x => x.id === s.lastAgentId); return a ? a.status : s.lastStatus; };
  $('#main').innerHTML = `<div class="topbar"><button class="icon-btn menu-toggle" id="menuT">${ICON.menu}</button><div class="title"></div></div>
  <div class="scroll"><div class="page">
    <div class="page-head"><h2>⏰ שגרות</h2><button class="primary" id="newSched">+ שגרה חדשה</button></div>
    ${pageIntro('routines', 'שגרה = משימה שבוט עושה לבד, שוב ושוב — למשל "כל בוקר ב‑8 תסכם לי את המיילים". בוחרים מתבנית או כותבים במילים שלך, והתוצאה מגיעה אליך (גם למייל או לסלאק, אם תרצה).')}
    <div class="section-t">${list.length ? 'רעיונות לשגרות' : 'התחל מרעיון מוכן — לחיצה אחת'}</div>
    <div class="tpl-row">${TEMPLATES.map((t, i) => `<button class="tpl" data-tpl="${i}"><b>${esc(t.name)}</b><span>${esc(t.desc)}</span></button>`).join('')}</div>
    ${list.length ? `<div class="section-t">השגרות שלך</div><div class="cards">${list.map(s => {
      const st = runStatus(s);
      return `<div class="card ${s.enabled ? '' : 'off'}" data-sid="${s.id}">
        <div class="card-top"><h3 dir="auto">${esc(s.name)}</h3><span class="sw ${s.enabled ? 'on' : ''}" data-toggle="${s.id}" title="${s.enabled ? 'פעיל' : 'כבוי'}"></span></div>
        <div class="when">${s.freq?.type === 'event' ? '<span>⚡</span>' : ICON.clock}<span dir="auto">${esc(freqText(s.freq))}</span>${s.freq?.type === 'event' ? (s.enabled ? `<span style="color:${s.eventError ? 'var(--red)' : 'var(--muted)'}">· ${s.eventError ? '⚠️ ' + esc(s.eventError) : !s.seen && s.freq.source !== 'webhook' ? 'מתחיל להאזין…' : 'מאזין' + (s.lastEventAt ? ' · אירוע אחרון ' + fmtWhen(s.lastEventAt) : s.lastPollAt ? ' · נבדק ' + fmtWhen(s.lastPollAt) : '')}</span>` : '') : s.enabled && s.nextRunAt ? `<span style="color:var(--muted)">· הבא: ${fmtWhen(s.nextRunAt)}</span>` : ''}</div>
        ${s.freq?.type === 'event' && s.freq.source === 'webhook' && s.hookToken ? `<div class="hook-url"><code dir="ltr">${esc(hookUrl(s))}</code><button class="mini" data-copytext="${esc(hookUrl(s))}">העתק</button></div>` : ''}
        <div class="prompt" dir="auto">${esc(plainPrompt(s.prompt))}</div>
        <div class="card-foot">
          ${personaOf(s.personaId) ? `<span class="persona-chip">${personaAvatar(personaOf(s.personaId), 18)} ${esc(personaOf(s.personaId).name)}</span>` : ''}
          ${s.enabled && s.nextRunAt ? `<span class="chip">⏭ ${esc(fmtNext(s.nextRunAt))}</span>` : ''}
          ${hasDeliver(s.deliver) ? `<span class="chip">${ICON.mail.replace('<svg', '<svg width="12" height="12"')} ${esc(deliverLabel(s.deliver))}</span>` : ''}
          ${s.lastRunAt ? `<button class="lnk" data-open="${s.lastAgentId}"><span class="dot ${st || 'idle'}"></span>ריצה אחרונה: ${fmtWhen(s.lastRunAt)}</button>` : ''}
          <span class="sp"></span>
          ${s.history?.length ? `<button class="ghost" data-hist="${s.id}" style="padding:6px 12px;font-size:13px">היסטוריה (${s.history.length})</button>` : ''}
          <button class="ghost" data-run="${s.id}" data-test="${s.enabled ? '' : '1'}" style="padding:6px 12px;font-size:13px">${ICON.play} ${s.enabled ? 'הרץ עכשיו' : 'הרצת בדיקה'}</button>
          <button class="ghost" data-edit="${s.id}" style="padding:6px 12px;font-size:13px">עריכה</button>
        </div>${S.histOpen?.has(s.id) ? histHTML(s) : ''}</div>`;
    }).join('')}</div>` : ''}
    ${watchersHTML()}
    <div class="hint-line" style="margin-top:22px">שגרות רצות כל עוד Agent Hub פתוח (גם ברקע, מסרגל התפריטים). ${S.settings.keepAwake === 'off' ? 'המק עלול להירדם ולפספס — אפשר להשאיר אותו ער בהגדרות.' : 'המק נשאר ער לקראת שגרה (ובזמן האזנה לאירועים כשהוא מחובר לחשמל); מכסה סגור עדיין מרדים אותו.'} ריצה שהוחמצה תרוץ כשהמחשב מתעורר, עד 6 שעות אחרי הזמן. משימה שנקטעה בגלל סגירה או עדכון ממשיכה לבד בהפעלה הבאה.</div>
  </div></div>`;
  wireTop(); renderList();
  $('#newSched').addEventListener('click', () => openSchedEditor(null, {}));
  history.replaceState(null, '', '#schedules');
}
$('#lightbox').addEventListener('click', () => $('#lightbox').classList.remove('open'));
document.addEventListener('click', e => { const c = e.target.closest('[data-copytext]'); if (!c) return; e.preventDefault(); e.stopPropagation(); navigator.clipboard.writeText(c.dataset.copytext).then(() => toast('הועתק')); }, true);
$('#main').addEventListener('click', async e => {
  const shot = e.target.closest('.shot-link');
  if (shot) { e.preventDefault(); $('#lightbox img').src = shot.src; $('#lightbox').classList.add('open'); return; }
  const t = e.target.closest('[data-fb],[data-reflect],[data-tpl],[data-toggle],[data-run],[data-edit],[data-open],[data-copy],[data-redeliver],[data-gop],[data-addp],[data-takeover],[data-resume],[data-full],[data-skill],[data-file],[data-panetab],[data-panefile],[data-panefull],[data-paneclose],[data-artopen],[data-artinline],[data-artsave],[data-addch],[data-chedit],[data-gochan],[data-teach],[data-focuschrome],[data-teachnote],[data-teachdone],[data-hist],[data-routine],[data-pause],[data-chreset],[data-actf],[data-scan],[data-sg-go],[data-sg-edit],[data-sg-no],[data-goal-done],[data-goal-del],[data-mem-tab],[data-mem-save],[data-st-sync],[data-st-run],[data-st-edit],[data-st-done],[data-st-all],[data-par-q],[data-boardp],[data-w-act],[data-w-del],[data-fu-del],[data-goal-measure],[data-expand],[data-older],[data-profile]');
  if (!t) return;
  if (t.matches('[data-addp]')) return openPersonaEditor(null);
  if (t.matches('[data-addch]')) return openChannelEditor(null);
  if (t.matches('[data-gochan]')) return renderChannel(t.dataset.gochan);
  if (t.matches('[data-teach]')) return openTeach(t.dataset.teach || S.personaView || null);
  if (t.matches('[data-focuschrome]')) return api('/api/focus-chrome', { method: 'POST' }).catch(() => {});
  if (S.current && t.matches('[data-teachnote],[data-teachdone]')) {
    const note = $('#teachNote')?.value.trim();
    if (t.matches('[data-teachnote]') && !note) return;
    try { await api(`/api/agents/${S.current.id}/teach`, { method: 'POST', body: { note: note || undefined, done: t.matches('[data-teachdone]') } }); if ($('#teachNote')) $('#teachNote').value = ''; toast(t.matches('[data-teachdone]') ? 'הבוט מסכם את מה שלמד…' : 'ההערה נשלחה'); } catch (er) { toast(er.message); }
    return;
  }
  if (t.matches('[data-chedit]')) return openChannelEditor(S.channels.find(c => c.id === S.channelView));
  if (t.matches('[data-scan]')) { t.disabled = true; try { const r = await api('/api/scan', { method: 'POST' }); upsertSummary(r.agent); renderDash(); toast('הצוות סורק — ההצעות יופיעו כאן'); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-sg-go],[data-sg-edit],[data-sg-no]')) {
    const card = t.closest('[data-sugg]'), id = card.dataset.sugg;
    if (t.matches('[data-sg-edit]')) { S.suggEdit = S.suggEdit === id ? null : id; return renderDash(); }
    if (t.matches('[data-sg-no]')) { const fb = prompt('למה זה לא רלוונטי? (לא חובה — עוזר לצוות ללמוד מה מעניין אותך)') ?? null; if (fb === null) return; try { await api('/api/suggestions/' + id, { method: 'POST', body: { action: 'dismiss', feedback: fb } }); } catch (er) { toast(er.message); } return; }
    const ta = card.querySelector('[data-sg-task]'), sel = card.querySelector('[data-sg-p]');
    t.disabled = true;
    try { const r = await api('/api/suggestions/' + id, { method: 'POST', body: { action: 'accept', ...(ta ? { task: ta.value } : {}), ...(sel ? { personaId: sel.value || null } : {}) } }); S.suggEdit = null; upsertSummary(r.agent); toast('יצא לדרך ✓'); } catch (er) { toast(er.message); t.disabled = false; }
    return;
  }
  if (t.matches('[data-st-all]')) { S.stAll = !S.stAll; return renderDash(); }
  if (t.matches('[data-boardp]')) { S.boardP = t.dataset.boardp || null; return renderBoard(); }
  if (t.matches('[data-w-act]')) { try { await api('/api/watchers/' + t.dataset.w, { method: 'POST', body: { action: t.dataset.wAct } }); toast(t.dataset.wAct === 'check' ? 'בודק עכשיו…' : t.dataset.wAct === 'pause' ? 'השומר מושהה' : 'השומר פעיל'); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-w-del]')) { if (!confirm('למחוק את השומר?')) return; try { await api('/api/watchers/' + t.dataset.wDel, { method: 'DELETE' }); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-fu-del]')) { try { await api('/api/followups/' + t.dataset.fuDel, { method: 'DELETE' }); toast('התזכורת בוטלה'); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-goal-measure]')) { try { await api('/api/goals/' + t.dataset.goalMeasure, { method: 'PATCH', body: { measure: true } }); toast('📈 מודד עכשיו — יופיע כאן בעוד דקה‑שתיים'); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-par-q]')) { t.disabled = true; try { const r = await api('/api/agents/' + S.current.id + '/parallel', { method: 'POST', body: { qi: Number(t.dataset.parQ) } }); upsertSummary(r.agent); toast('⚡ רץ במקביל בשיחה נפרדת'); openAgent(r.agent.id); } catch (er) { toast(er.message); t.disabled = false; } return; }
  if (t.matches('[data-st-sync]')) { t.disabled = true; try { await api('/api/stasks/sync', { method: 'POST' }); S.stasks = { ...S.stasks, syncing: true }; renderDash(); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-st-run],[data-st-edit],[data-st-done]')) {
    const row = t.closest('[data-st]'), id = row.dataset.st, task = (S.stasks.tasks || []).find(x => x.id === id); if (!task) return;
    if (t.matches('[data-st-edit]')) { S.stEdit = S.stEdit === id ? null : id; return renderDash(); }
    if (t.matches('[data-st-done]')) { const on = task.status !== 'done'; task.status = on ? 'done' : (task.agentId ? 'ready' : 'open'); if (!on) task.autoDone = ''; renderDash(); try { await api('/api/stasks/' + id, { method: 'POST', body: { action: on ? 'done' : 'undo' } }); toast(on ? '✓ סומן — מתעדכן גם בצ׳ק ליסט בסלאק' : 'סומן כפתוח'); } catch (er) { toast(er.message); } return; }
    const sel = row.querySelector('[data-st-p]'), ex = row.querySelector('[data-st-extra]');
    t.disabled = true;
    try { const r = await api('/api/stasks/' + id, { method: 'POST', body: { action: 'run', ...(sel ? { personaId: sel.value || null } : {}), ...(ex && ex.value.trim() ? { extra: ex.value.trim() } : {}) } }); S.stEdit = null; upsertSummary(r.agent); toast(S.stasks.conf?.notify !== false ? 'יצא לדרך ✓ — התשובה תגיע גם לסלאק שלך' : 'יצא לדרך ✓'); } catch (er) { toast(er.message); t.disabled = false; }
    return;
  }
  if (t.matches('[data-fb]')) {
    const aid = t.dataset.fba, ts = Number(t.dataset.fbts), k = t.dataset.fb, on = t.classList.contains('on');
    if (k === 'down' && !on) {
      const box = t.closest('.msg, .post'); if (!box || box.querySelector('.fb-form')) return;
      box.insertAdjacentHTML('beforeend', `<form class="fb-form"><input class="inp" dir="auto" placeholder="מה לא היה טוב? משפט אחד — הבוט ילמד מזה"><button class="primary" type="submit">שלח</button><button class="ghost" type="button" data-fbx>ביטול</button></form>`);
      const f = box.querySelector('.fb-form'), inp = f.querySelector('input'); inp.focus();
      f.querySelector('[data-fbx]').onclick = () => f.remove();
      f.onsubmit = async ev => {
        ev.preventDefault(); const btn = f.querySelector('.primary'); btn.disabled = true; btn.innerHTML = '<i class="spin"></i>';
        try { const r = await api(`/api/agents/${aid}/feedback`, { method: 'POST', body: { ts, vote: 'down', note: inp.value.trim() } }); f.remove(); toast(r.lesson ? '🧠 הבוט למד: ' + r.lesson : 'נרשם 👎'); }
        catch (er) { toast(er.message); btn.disabled = false; btn.textContent = 'שלח'; }
      };
      return;
    }
    try { await api(`/api/agents/${aid}/feedback`, { method: 'POST', body: { ts, vote: on ? null : k } }); if (!on && k === 'up') toast('👍 נרשם — תודה'); } catch (er) { toast(er.message); }
    return;
  }
  if (t.matches('[data-reflect]')) { t.disabled = true; try { await api('/api/reflect', { method: 'POST' }); toast('🪞 הבוטים מסכמים את השבוע — זה ייקח כמה דקות'); } catch (er) { toast(er.message); t.disabled = false; } return; }
  if (t.matches('[data-mem-tab]')) { S.memTab = t.dataset.memTab; return renderMemory(); }
  if (t.matches('[data-mem-save]')) {
    const k = t.dataset.memSave, ta = document.querySelector(`[data-mem-text="${k}"]`); if (!ta) return;
    try { await api(k === 'about' ? '/api/memory/about' : k === 'facts' ? '/api/memory/facts' : '/api/memory/bot/' + k, { method: 'PUT', body: { text: ta.value } }); toast('נשמר — הבוטים יקראו את זה מהמשימה הבאה'); if (S.memory) { if (k === 'about') S.memory.about = ta.value; else if (k === 'facts') S.memory.facts = ta.value; else { const b = S.memory.bots.find(x => x.personaId === k); if (b) b.notes = ta.value; } } } catch (er) { toast(er.message); }
    return;
  }
  if (t.matches('[data-goal-done]')) { const g = S.goals.find(x => x.id === t.dataset.goalDone); try { await api('/api/goals/' + g.id, { method: 'PATCH', body: { status: g.status === 'done' ? 'active' : 'done' } }); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-goal-del]')) { if (!confirm('למחוק את היעד?')) return; try { await api('/api/goals/' + t.dataset.goalDel, { method: 'DELETE' }); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-chreset]')) {
    const ch = S.channels.find(c => c.id === S.channelView); if (!ch) return;
    if (!confirm(`להתחיל שיחה חדשה ב‑#${ch.name}?\nהבוטים יקבלו סיכום של כל מה שהיה (החלטות, ממצאים, משימות פתוחות) ויתחילו הקשר נקי. ההיסטוריה נשארת בקבוצה.`)) return;
    t.disabled = true; t.innerHTML = '<i class="spin"></i> מסכם…';
    try { const r = await api(`/api/channels/${ch.id}/reset`, { method: 'POST' }); const k = S.channels.findIndex(c => c.id === r.channel.id); if (k >= 0) S.channels[k] = r.channel; renderChannelFeed(); toast('התחילה שיחה חדשה — הבוטים זוכרים את הסיכום'); } catch (er) { toast(er.message); }
    t.disabled = false; t.innerHTML = '↺ שיחה חדשה';
    return;
  }
  if (t.matches('[data-expand]')) { S.expanded.add(t.dataset.expand); const b = t.closest('.bub, .tc-ans'); if (b) { b.classList.remove('long'); t.remove(); } return; }
  if (t.matches('[data-older]')) { t.disabled = true; return loadOlder(); }
  if (t.matches('[data-profile]')) return renderPersona(t.dataset.profile);
  const a0 = S.current;
  if (a0 && t.matches('[data-panetab]')) { S.paneTab[a0.id] = t.dataset.panetab; S.paneAuto[a0.id] = false; return renderPane(); }
  if (a0 && t.matches('[data-panefile]')) { S.paneFile[a0.id] = t.dataset.panefile; S.paneTab[a0.id] = 'files'; S.paneAuto[a0.id] = false; S.paneClosed.delete(a0.id); S.paneOpened.add(a0.id); return renderAgent(); }
  if (a0 && t.matches('[data-panefull]')) { S.paneFull = !S.paneFull; return renderAgent(); }
  if (a0 && t.matches('[data-paneclose]')) { S.paneClosed.add(a0.id); S.paneOpened.delete(a0.id); S.paneFull = false; return renderAgent(); }
  if (a0 && t.matches('[data-artopen]')) { S.paneDoc = { id: a0.id, i: +t.dataset.artopen }; S.paneTab[a0.id] = 'doc'; S.paneAuto[a0.id] = false; S.paneClosed.delete(a0.id); S.paneOpened.add(a0.id); return renderAgent(); }
  if (a0 && t.matches('[data-artinline]')) { S.inlineArt.add(`${a0.id}:${t.dataset.artinline}`); return updateMsg(+t.dataset.artinline); }
  if (a0 && t.matches('[data-artsave]')) { try { const r = await api(`/api/agents/${a0.id}/artifact`, { method: 'POST', body: { i: +t.dataset.artsave } }); toast('נשמר: ' + r.path.split('/').pop()); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-pause]') && S.current) { try { await api(`/api/agents/${S.current.id}/pause`, { method: 'POST', body: {} }); toast('הבוט הושהה'); } catch (er) { toast(er.message); } return; }
  if (t.matches('[data-takeover],[data-resume]') && S.current) {
    if (t.matches('[data-takeover]')) { S.paneFull = true; S.paneTab[S.current.id] = 'browser'; }
    else S.paneFull = false;
    try { await api(`/api/agents/${S.current.id}/${t.matches('[data-takeover]') ? 'pause' : 'resume'}`, { method: 'POST', body: { open: true } }); if (t.matches('[data-takeover]')) toast('הבוט הושהה — הכרום שלך. כשתסיים לחץ "החזר שליטה"'); } catch (er) { toast(er.message); }
    return;
  }
  if (t.matches('[data-full]')) { const sh = S.current && lastShotOf(S.current); if (sh) { $('#lightbox img').src = sh.image; $('#lightbox').classList.add('open'); } return; }
  if (t.matches('[data-file]')) { api('/api/open', { method: 'POST', body: { path: t.dataset.file } }).catch(er => toast(er.message)); return; }
  if (t.matches('[data-skill]') && S.current) {
    t.disabled = true; t.innerHTML = '<i class="spin"></i> מנסח מיומנות…';
    try { const r = await api(`/api/agents/${S.current.id}/skill`, { method: 'POST' }); toast(`נשמר כמיומנות /${r.slug} — כל הסוכנים יכולים להשתמש בה`); t.innerHTML = `✓ /${esc(r.slug)}`; }
    catch (er) { toast(er.message); t.disabled = false; t.innerHTML = '💡 שמור כמיומנות'; }
    return;
  }
  if (t.dataset.gop) { if (t.closest('.hd-who')) renderPersona(t.dataset.gop); else openBotChat(t.dataset.gop); }
  else if (t.dataset.tpl) { const tp = TEMPLATES[+t.dataset.tpl]; openSchedEditor(null, { ...tp, deliver: { email: tp.deliver.email === '@me' ? S.me.email : tp.deliver.email, slack: tp.deliver.slack } }); }
  else if (t.dataset.toggle) { const s = S.schedules.find(x => x.id === t.dataset.toggle); try { await api('/api/schedules/' + s.id, { method: 'PATCH', body: { enabled: !s.enabled } }); } catch (er) { toast(er.message); } }
  else if (t.dataset.hist) { (S.histOpen ||= new Set()).has(t.dataset.hist) ? S.histOpen.delete(t.dataset.hist) : S.histOpen.add(t.dataset.hist); renderSchedules(); }
  else if (t.dataset.routine) openSchedEditor(S.schedules.find(x => x.id === t.dataset.routine));
  else if (t.dataset.run) { try { const { agent } = await api(`/api/schedules/${t.dataset.run}/run`, { method: 'POST', body: { test: !!t.dataset.test } }); upsertSummary(agent); openAgent(agent.id, agent); } catch (er) { toast(er.message); } }
  else if (t.dataset.edit) openSchedEditor(S.schedules.find(x => x.id === t.dataset.edit));
  else if (t.dataset.open) { if (S.agents.some(a => a.id === t.dataset.open)) openAgent(t.dataset.open); else toast('הריצה נמחקה מההיסטוריה'); }
  else if (t.dataset.copy) { const m = S.current.messages[+t.dataset.copy]; navigator.clipboard.writeText(answerOf(m) || m.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n')).then(() => toast('הועתק')); }
  else if (t.dataset.redeliver) { try { await api(`/api/agents/${S.current.id}/redeliver`, { method: 'POST', body: { i: +t.dataset.redeliver } }); } catch (er) { toast(er.message); } }
});

let editing = null, ed = null;
function openSchedEditor(s, preset = {}) {
  editing = s || null;
  const src = s || preset;
  ed = {
    personaId: src.personaId || '', chrome: !!src.chrome, name: src.name || '', prompt: src.prompt || '', model: src.model || 'claude-sonnet-5-5', effort: src.effort || '', permissionMode: src.permissionMode || 'auto', cwd: src.cwd || '',
    enabled: s ? s.enabled : true,
    freq: JSON.parse(JSON.stringify(src.freq || { type: 'daily', time: '08:00', days: [0, 1, 2, 3, 4] })),
    deliver: { email: src.deliver?.email || '', slack: src.deliver?.slack || '' },
  };
  if (ed.freq.type === 'daily' && !ed.freq.days?.length) ed.freq.days = [0, 1, 2, 3, 4, 5, 6];
  if (ed.freq.type === 'interval') ed.unit = ed.freq.everyMinutes % 60 === 0 ? 'h' : 'm';
  $('#schedTitle').textContent = s ? 'עריכת שגרה' : 'שגרה חדשה';
  $('#schedDel').style.display = s ? '' : 'none';
  renderSchedForm();
  $('#schedModal').classList.add('open');
  setTimeout(() => $('#fName')?.focus(), 30);
}
function freqFields() {
  const f = ed.freq;
  if (f.type === 'event') {
    const e = EVENT_SRC[f.source] || EVENT_SRC.email;
    return `<div class="seg" id="fSrc" style="margin-bottom:10px">${Object.entries(EVENT_SRC).map(([k, v]) => `<button type="button" data-src="${k}" class="${f.source === k ? 'on' : ''}">${v.icon} ${v.label}</button>`).join('')}</div>
      ${f.source === 'folder' ? `<input class="inp ltr" id="fFolder" placeholder="${esc(e.ph)}" value="${esc(f.folder || '')}">` : f.source === 'webhook' ? `<div class="hook-url">${editing?.hookToken && editing.freq?.source === 'webhook' ? `<code dir="ltr">${esc(hookUrl(editing))}</code><button type="button" class="mini" data-copytext="${esc(hookUrl(editing))}">העתק</button>` : '<span class="st-label">הכתובת תופיע אחרי השמירה</span>'}</div>` : `<input class="inp" id="fQuery" dir="auto" placeholder="${esc(e.ph)}" value="${esc(f.query || '')}">`}
      <small>${esc(e.hint)}${f.source === 'webhook' ? ` דוגמה: <code dir="ltr">curl -X POST "&lt;הכתובת&gt;" -d '{"text":"..."}'</code>` : ''}</small>
      ${f.source === 'email' || f.source === 'slack' ? `<div class="in-row" style="align-items:center;margin-top:8px"><span>בדיקה כל</span><select class="inp" id="fPoll" style="width:120px">${[5, 10, 15, 30, 60].map(n => `<option value="${n}" ${(f.everyMinutes || 10) === n ? 'selected' : ''}>${n} דקות</option>`).join('')}</select><small style="margin:0">כל בדיקה היא קריאה קצרה ל‑Haiku מהתוכנית שלך. מאזינים מרגע השמירה — מה שכבר נמצא לא מפעיל.</small></div>` : ''}
      ${f.source === 'folder' ? '<small>הקבצים שכבר נמצאים בתיקייה לא מפעילים — רק מה שנכנס מעכשיו.</small>' : ''}`;
  }
  if (f.type === 'interval') {
    const unit = ed.unit || 'h', val = unit === 'h' ? f.everyMinutes / 60 : f.everyMinutes;
    return `<div class="in-row" style="align-items:center"><span>כל</span><input class="inp" id="fEvery" type="number" min="1" style="width:90px" value="${val || 1}"><select class="inp" id="fUnit" style="width:110px"><option value="h" ${unit === 'h' ? 'selected' : ''}>שעות</option><option value="m" ${unit === 'm' ? 'selected' : ''}>דקות</option></select></div><small>מינימום 15 דקות. הספירה מתחילה מרגע השמירה.</small>`;
  }
  if (f.type === 'once') {
    const v = f.at ? new Date(new Date(f.at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    return `<input class="inp" id="fAt" type="datetime-local" style="max-width:260px;direction:ltr" value="${v}">`;
  }
  return `<div class="in-row" style="align-items:center"><span>בשעה</span><input class="inp" id="fTime" type="time" style="width:130px;direction:ltr" value="${esc(f.time || '08:00')}"></div>
    <div class="days">${DAYS.map((d, i) => `<button type="button" data-day="${i}" class="${f.days.includes(i) ? 'on' : ''}">${d}</button>`).join('')}</div>`;
}
function renderSchedForm() {
  const f = ed.freq;
  $('#schedBody').innerHTML = `<div class="form-grid">
    <div class="field" style="grid-column:span 2"><label>שם</label><input class="inp" id="fName" dir="auto" placeholder="למשל: סיכום מיילים בוקר" value="${esc(ed.name)}"></div>
    <div class="field"><label>הבוט שמבצע</label><select class="inp" id="fPersona"><option value="">🤖 בוט כללי</option>${S.personas.map(p => `<option value="${p.id}" ${p.id === ed.personaId ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}</select></div>
    <div class="field span3"><label>מה הבוט צריך לעשות</label><textarea class="inp" id="fPrompt" dir="auto" placeholder="תאר את המשימה כמו שהיית מסביר לעוזר אישי…">${esc(ed.prompt)}</textarea></div>
    <div class="field span3"><label>מתי</label><div class="seg" id="fType"><button type="button" data-t="daily" class="${f.type === 'daily' ? 'on' : ''}">ימים ושעה קבועים</button><button type="button" data-t="interval" class="${f.type === 'interval' ? 'on' : ''}">כל כמה זמן</button><button type="button" data-t="once" class="${f.type === 'once' ? 'on' : ''}">פעם אחת</button><button type="button" data-t="event" class="${f.type === 'event' ? 'on' : ''}">⚡ כשמשהו קורה</button></div><div style="margin-top:10px" id="fFreq">${freqFields()}</div></div>
    <details class="field span3 adv"><summary>⚙️ הגדרות מתקדמות (לא חובה)</summary><div class="form-grid" style="margin-top:10px">
    <div class="field"><label>מודל</label><select class="inp" id="fModel">${S.models.map(m => `<option value="${m.id}" ${m.id === ed.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>
    <div class="field"><label>הרשאות</label><select class="inp" id="fPerm">${S.perms.map(p => `<option value="${p.id}" ${p.id === ed.permissionMode ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
    <div class="field"><label>מאמץ</label><select class="inp" id="fEffort">${S.efforts.map(e => `<option value="${e}" ${e === ed.effort ? 'selected' : ''}>${EFFORT_LABEL[e]}</option>`).join('')}</select></div>
    </div></details>
    <div class="span3" style="display:grid;grid-template-columns:1fr 1fr;gap:4px">${deliverFields(ed.deliver, 'f').replace(/class="field"/g, 'class="field" style="padding:8px 4px"')}</div>
    <details class="field span3 adv"><summary>📁 תיקיית עבודה (לא חובה)</summary><input class="inp ltr" id="fCwd" placeholder="ריק = תיקייה קבועה למשימה הזו" value="${esc(ed.cwd)}" style="margin-top:8px"></details>
    <div class="field span3"><div class="sw-row" id="fChrome"><span class="sw ${ed.chrome ? 'on' : ''}"></span><div><span>גישה לכרום</span><small>${ed.personaId && personaOf(ed.personaId)?.chrome ? 'לבוט הזה כבר יש גישה לכרום מההגדרות שלו.' : 'הבוט יוכל לפתוח טאבים ולגלוש בכרום שלך בזמן הריצה.'}</small></div></div></div>
    <div class="field span3" style="display:flex;align-items:center;gap:10px"><span class="sw ${ed.enabled ? 'on' : ''}" id="fEnabled"></span><span>${ed.enabled ? 'פעילה' : 'כבויה'}</span></div>
  </div>`;
  wireMeButtons($('#schedBody'));
  $('#fType').addEventListener('click', e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    collectForm();
    const t = b.dataset.t;
    if (t === 'daily') ed.freq = { type: 'daily', time: ed.freq.time || '08:00', days: ed.freq.days?.length ? ed.freq.days : [0, 1, 2, 3, 4] };
    if (t === 'interval') { ed.freq = { type: 'interval', everyMinutes: ed.freq.everyMinutes || 120 }; ed.unit = 'h'; }
    if (t === 'once') ed.freq = { type: 'once', at: ed.freq.at || new Date(Date.now() + 3600e3).toISOString() };
    if (t === 'event') ed.freq = { type: 'event', source: ed.freq.source || 'email', query: ed.freq.query || '', folder: ed.freq.folder || '', everyMinutes: ed.freq.everyMinutes && ed.freq.everyMinutes <= 60 ? ed.freq.everyMinutes : 10 };
    renderSchedForm();
  });
  $('#fSrc')?.addEventListener('click', e => { const b = e.target.closest('[data-src]'); if (!b) return; collectForm(); ed.freq.source = b.dataset.src; renderSchedForm(); });
  $('#schedBody').querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => {
    const d = +b.dataset.day, days = ed.freq.days;
    ed.freq.days = days.includes(d) ? days.filter(x => x !== d) : [...days, d];
    b.classList.toggle('on');
  }));
  $('#fUnit')?.addEventListener('change', e => { collectForm(); ed.unit = e.target.value; });
  $('#fEnabled').addEventListener('click', () => { collectForm(); ed.enabled = !ed.enabled; renderSchedForm(); });
  $('#fChrome').addEventListener('click', () => { ed.chrome = !ed.chrome; $('#fChrome .sw').classList.toggle('on', ed.chrome); });
}
function collectForm() {
  ed.name = $('#fName').value.trim(); ed.prompt = $('#fPrompt').value.trim(); ed.personaId = $('#fPersona').value || null;
  ed.model = $('#fModel').value; ed.permissionMode = $('#fPerm').value; ed.effort = $('#fEffort').value; ed.cwd = $('#fCwd').value.trim();
  ed.deliver = readDeliver('f');
  const f = ed.freq;
  if (f.type === 'daily') f.time = $('#fTime').value || '08:00';
  if (f.type === 'interval') { const n = Math.max(1, Number($('#fEvery').value) || 1); ed.unit = $('#fUnit').value; f.everyMinutes = ed.unit === 'h' ? n * 60 : n; }
  if (f.type === 'once') { const v = $('#fAt').value; f.at = v ? new Date(v).toISOString() : null; }
  if (f.type === 'event') { if ($('#fQuery')) f.query = $('#fQuery').value.trim(); if ($('#fFolder')) f.folder = $('#fFolder').value.trim(); if ($('#fPoll')) f.everyMinutes = +$('#fPoll').value; }
}
$('#schedForm').addEventListener('submit', async e => {
  e.preventDefault(); collectForm();
  if (!ed.prompt) return toast('כתוב מה הבוט צריך לעשות');
  if (ed.freq.type === 'daily' && !ed.freq.days.length) return toast('בחר לפחות יום אחד');
  if (ed.freq.type === 'interval' && ed.freq.everyMinutes < 15) return toast('מינימום 15 דקות');
  if (ed.freq.type === 'once' && (!ed.freq.at || new Date(ed.freq.at) < new Date())) return toast('בחר זמן עתידי');
  if (ed.freq.type === 'event' && ed.freq.source === 'folder' && !ed.freq.folder) return toast('כתוב איזו תיקייה להאזין לה');
  if (ed.freq.type === 'event' && ed.freq.source === 'slack' && !ed.freq.query) return toast('כתוב ערוץ או חיפוש בסלאק');
  const body = { ...ed, freq: ed.freq.type === 'daily' && ed.freq.days.length === 7 ? { ...ed.freq, days: [] } : ed.freq };
  delete body.unit;
  try {
    const r = editing ? await api('/api/schedules/' + editing.id, { method: 'PATCH', body }) : await api('/api/schedules', { method: 'POST', body });
    $('#schedModal').classList.remove('open');
    toast(r.schedule.freq?.type === 'event' ? (r.schedule.enabled ? 'נשמר · מאזין מעכשיו ⚡' : 'נשמר') : r.schedule.enabled && r.schedule.nextRunAt ? 'נשמר · ריצה הבאה ' + fmtWhen(r.schedule.nextRunAt) : 'נשמר');
    if (S.view !== 'schedules') renderSchedules();
  } catch (er) { toast(er.message); }
});
$('#schedDel').addEventListener('click', async () => {
  if (!editing || !confirm(`למחוק את "${editing.name}"?`)) return;
  try { await api('/api/schedules/' + editing.id, { method: 'DELETE' }); $('#schedModal').classList.remove('open'); } catch (er) { toast(er.message); }
});
$('#schedModal').addEventListener('click', e => { if (e.target.id === 'schedModal' || e.target.closest('[data-close]')) $('#schedModal').classList.remove('open'); });

/* ---------------- live events ---------------- */
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = ev => {
    const d = JSON.parse(ev.data);
    if (d.type === 'hello') { if (connect.lost) { connect.lost = false; boot(true); } return; }
    if (d.type === 'usage') { S.usage = d.usage; renderUsage(); }
    if (d.type === 'me') S.me = d.me;
    if (d.type === 'pending' && S.view === 'agent' && S.current?.threads?.length) setTimeout(() => refreshThreadCards(S.current), 0);
    if (d.type === 'pending') {
      const before = new Set(S.pending.map(x => x.id));
      S.pending = d.pending;
      const fresh = S.pending.filter(x => !before.has(x.id));
      for (const it of fresh) {
        const p = personaOf(it.personaId);
        toast(`${it.kind === 'question' ? '❓' : '⏸'} ${p ? p.name : 'בוט'} ${it.kind === 'question' ? 'שואל אותך' : 'ממתין לאישור שלך'}`);
        if (!S.settings.isApp && document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(it.kind === 'question' ? 'בוט שואל אותך' : 'ממתין לאישור שלך', { body: it.question || actionLabel(it.tool_name) });
      }
      renderList(); renderDash(); updatePersonaLive();
      if (S.view === 'agent' && S.current) { renderAgentExtra(); renderPendDock(); const i = S.current.messages.length - 1; if (i >= 0) updateMsg(i); }
    }
    if (d.type === 'mem') { S.settings.memPressure = d.pressure; if (S.view === 'settings') renderSettingsPage(); }
    if (d.type === 'followups') { S.followups = d.followups; if (S.view === 'agent') renderAgentExtra(); }
    if (d.type === 'watchers') { S.watchers = d.watchers; if (S.view === 'schedules') { const st = $('.scroll')?.scrollTop; renderSchedules(); if (st) $('.scroll').scrollTop = st; } if (S.view === 'agent') renderAgentExtra(); }
    if (d.type === 'agent' && S.view === 'board' && !document.querySelector('.bfilter:hover')) { clearTimeout(S.boardT); S.boardT = setTimeout(() => { if (S.view === 'board') { const st = $('.scroll')?.scrollTop; renderBoard(); if (st) $('.scroll').scrollTop = st; } }, 300); }
    if (d.type === 'goals') { S.goals = d.goals; if (S.view === 'memory' && (S.memTab || 'about') === 'goals' && !document.activeElement?.closest?.('#goalForm')) renderGoals(); }
    if (d.type === 'stasks') { S.stasks = d.stasks; if (S.view === 'home') renderDash(); }
    if (d.type === 'suggestions') { S.suggestions = d.suggestions; renderList(); if (S.view === 'home') renderDash(); }
    if (d.type === 'activity') { (S.activity ||= []).unshift(d.entry); if (S.activity.length > 3000) S.activity.length = 3000; if (S.view === 'activity') renderActivityList(); }
    if (d.type === 'channels') { S.channels = d.channels; renderList(); if (S.view === 'channel' && !S.channels.some(c => c.id === S.channelView)) renderHome(); }
    if (S.view === 'channel' && ((d.type === 'agent' && d.agent.channelId === S.channelView) || d.type === 'pending' || d.type === 'channels')) setTimeout(renderChannelFeed, 0);
    if (d.type === 'vault') { S.vault = d.vault; if ($('#vaultModal').classList.contains('open') && vaultTab === 'vault' && !document.activeElement?.closest?.('#vaultModal')) renderVault(); else if ($('#vaultModal').classList.contains('open')) renderVault(); }
    if (d.type === 'personas') { S.personas = d.personas; renderList(); if (S.view === 'persona' && !personaOf(S.personaView)) renderHome(); }
    if (d.type === 'settings') { S.settings = d.settings; renderSettings(); }
    if (d.type === 'slack') { S.settings.slack = { ...(S.settings.slack || {}), state: d.slack }; renderSettings(); }
    if (d.type === 'caps') { S.caps = d.caps; if ($('#capsModal').classList.contains('open')) renderCaps(); }
    if (d.type === 'schedules') { S.schedules = d.schedules; if (S.view === 'schedules') { const st = $('.scroll')?.scrollTop; renderSchedules(); if (st) $('.scroll').scrollTop = st; } else renderList(); }
    if (d.type === 'agent') {
      const prev = S.agents.find(x => x.id === d.agent.id);
      upsertSummary(d.agent);
      if (S.view === 'schedules' && d.agent.scheduleId) { const st = $('.scroll')?.scrollTop; renderSchedules(); if (st) $('.scroll').scrollTop = st; } else renderList();
      if (S.view === 'persona' && d.agent.personaId === S.personaView && $('#pTasks')) { $('#pTasks').innerHTML = personaTasksHTML(personaOf(S.personaView)); updatePersonaLive(); }
      if (S.view === 'home') renderDash();
      if (S.view === 'agent' && S.current?.id === d.agent.id) { S.current.act = d.agent.act; S.current.paused = d.agent.paused; S.current.queue = d.agent.queue; const nt = (d.agent.threads || []).length !== (S.current.threads || []).length; S.current.threads = d.agent.threads; if (nt) refreshThreadCards(S.current); renderPane(); renderAgentExtra(); }
      if (S.view === 'agent' && S.current && d.agent.threadOf === S.current.id) refreshThreadCards(S.current);
      if (S.view === 'agent' && S.current && d.agent.parentId === S.current.id) { const k = $('.kids'); if (k) k.closest('.thread').outerHTML = kidsHTML(S.current); const li = S.current.messages.length - 1; if (li >= 0) updateMsg(li); }
      if (prev?.status === 'running' && d.agent.status !== 'running') notifyDone(d.agent);
      if (S.view === 'agent' && S.current?.id === d.agent.id) {
        const statusChanged = S.current.status !== d.agent.status;
        Object.assign(S.current, { status: d.agent.status, title: d.agent.title, model: d.agent.model, effort: d.agent.effort, permissionMode: d.agent.permissionMode, chrome: d.agent.chrome });
        if (statusChanged) { const v = $('#input')?.value; const top = $('#scroll')?.scrollTop; const was = nearBottom(); renderAgent(); if (v) { $('#input').value = v; $('#input').dispatchEvent(new Event('input')); } if (!was && top != null) $('#scroll').scrollTop = top; }
      }
    }
    if (d.type === 'full' && S.view === 'agent' && S.current?.id === d.agent.id) { S.current = d.agent; renderAgent(); }
    if (d.type === 'msg' && S.view === 'agent' && S.current?.id === d.id) {
      S.current.messages[d.i] = d.m; updateMsg(d.i);
      renderPane();
    }
    if (d.type === 'delta' && S.view === 'agent' && S.current?.id === d.id) {
      const m = S.current.messages[d.i]; if (!m) return;
      const last = m.blocks.at(-1);
      if (!last || last.type !== 'text') m.blocks.push({ type: 'text', text: d.text }); else last.text += d.text;
      scheduleTextRender(d.i);
    }
    if (d.type === 'deleted') { S.agents = S.agents.filter(x => x.id !== d.id); renderList(); if (S.current?.id === d.id) renderHome(); }
  };
  es.onerror = () => { connect.lost = true; };
}
function notifyDone(a) {
  const ok = a.status === 'idle';
  if (!(S.view === 'agent' && S.current?.id === a.id)) toast(`${ok ? '✓' : '⚠'} ${a.title.slice(0, 40)} — ${STATUS_LABEL[a.status]}`);
  // push, not pull: no OS notification for every finished task — only decisions (approvals/questions) and routines notify
}

/* ---------------- capabilities modal ---------------- */
let capsTab = 'skills';
function renderCaps() {
  const c = S.caps, q = $('#capsSearch').value.trim().toLowerCase(), body = $('#capsBody');
  if (!c) { body.innerHTML = '<div class="empty"><i class="spin"></i> טוען את הכישורים והחיבורים שלך…</div>'; return; }
  const f = s => !q || s.toLowerCase().includes(q);
  if (capsTab === 'skills') {
    const descs = Object.fromEntries((c.commands || []).map(x => [x.name, x.description]));
    const names = [...new Set([...(c.skills || []), ...(c.commands || []).map(x => x.name)])].filter(n => f(n + ' ' + (descs[n] || '')));
    body.innerHTML = names.length ? names.map(n => `<div class="cap"><div style="min-width:0"><div class="n">/${esc(n)}</div>${descs[n] ? `<div class="d" dir="auto">${esc(descs[n])}</div>` : ''}</div><button class="use" data-use="${esc(n)}">השתמש</button></div>`).join('') : '<div class="empty">לא נמצאו כישורים</div>';
  } else if (capsTab === 'mcp') {
    const lbl = { connected: 'מחובר', 'needs-auth': 'דורש התחברות', pending: 'מתחבר…', failed: 'נכשל' };
    const list = (c.mcp || []).filter(s => f(s.name)).sort((x, y) => (x.status !== 'connected') - (y.status !== 'connected') || x.name.localeCompare(y.name));
    body.innerHTML = (list.length ? list.map(s => `<div class="cap"><div class="n">${esc(s.name.replace(/^claude\.ai /, ''))}</div><span class="pill ${esc(s.status)}">${lbl[s.status] || esc(s.status)}</span></div>`).join('') : '<div class="empty">אין חיבורי MCP</div>')
      + '<div class="d" style="color:var(--dim);font-size:12.5px;padding-top:12px">החיבורים מגיעים מהגדרות Connectors בחשבון claude.ai שלך. חיבור שדורש התחברות — התחבר אליו ב‑claude.ai ואז לחץ רענון.</div>';
  } else {
    const ag = (c.agents || []).filter(f), pl = (c.plugins || []).filter(f);
    body.innerHTML = `<div class="group" style="padding-inline:0">סוכני משנה</div>${ag.map(n => `<div class="cap"><div class="n">${esc(n)}</div></div>`).join('') || '<div class="d">—</div>'}<div class="group" style="padding-inline:0">תוספים</div>${pl.map(n => `<div class="cap"><div class="n">${esc(n)}</div></div>`).join('') || '<div class="d">—</div>'}`;
  }
  body.querySelectorAll('[data-use]').forEach(b => b.addEventListener('click', () => {
    $('#capsModal').classList.remove('open');
    if (S.view === 'schedules') renderHome();
    const ta = $('#input'); if (!ta) return;
    ta.value = '/' + b.dataset.use + ' ' + ta.value; ta.dispatchEvent(new Event('input')); ta.focus();
  }));
}
async function openCaps(refresh) {
  $('#capsModal').classList.add('open'); renderCaps();
  if (refresh || !S.caps) { if (refresh) $('#capsBody').innerHTML = '<div class="empty"><i class="spin"></i> מרענן…</div>'; try { const r = await api('/api/capabilities' + (refresh ? '?refresh=1' : '')); S.caps = r.caps; } catch (e) { toast(e.message); } renderCaps(); }
}

/* ---------------- wiring ---------------- */
$('#newBtn').addEventListener('click', () => { $('#app').classList.remove('nav'); if (isSimple() && S.personas.length) openPersonaEditor(null); else renderHome(); });
$('#schedNav').addEventListener('click', () => { $('#app').classList.remove('nav'); renderSchedules(); });
$('.side').addEventListener('click', e => {
  const b = e.target.closest('[data-nav]'); if (!b) return;
  if (b.dataset.nav === 'settings') { $('#app').classList.remove('nav'); return renderSettingsPage(); }
  $('#app').classList.remove('nav');
  if (b.dataset.nav === 'home') renderHome();
  if (b.dataset.nav === 'board') renderBoard();
  if (b.dataset.nav === 'artifacts') renderArtifacts();
  if (b.dataset.nav === 'activity') renderActivity();
  if (b.dataset.nav === 'memory') renderMemory();
  if (b.dataset.nav === 'pending') { renderHome(); setTimeout(() => $('#pendList')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); if (!S.pending.length) toast('אין כרגע שום דבר שממתין לך 🎉'); }
});
$('#capsBtn').addEventListener('click', () => openCaps(false));
$('#capsClose').addEventListener('click', () => $('#capsModal').classList.remove('open'));
$('#capsRefresh').addEventListener('click', () => openCaps(true));
$('#capsModal').addEventListener('click', e => { if (e.target.id === 'capsModal') e.currentTarget.classList.remove('open'); });
$('#capsSearch').addEventListener('input', renderCaps);
$('#capsTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; capsTab = b.dataset.t; $('#capsTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); renderCaps(); });
$('#loginBtn').addEventListener('click', async () => { try { const r = await api('/api/settings', { method: 'POST', body: { launchAtLogin: !S.settings.launchAtLogin } }); S.settings = r.settings; renderSettings(); toast(S.settings.launchAtLogin ? 'Agent Hub יופעל אוטומטית עם המחשב' : 'הופעלה אוטומטית בוטלה'); } catch (e) { toast(e.message); } });
$('#list').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); if (confirm('למחוק את הבוט הזה מההיסטוריה? (הקבצים שיצר נשארים)')) api('/api/agents/' + del.dataset.del, { method: 'DELETE' }).catch(er => toast(er.message)); return; }
  if (e.target.closest('[data-addp]')) { e.stopPropagation(); openPersonaEditor(null); return; }
  if (e.target.closest('[data-gohome]')) { $('#app').classList.remove('nav'); renderHome(); return; }
  if (e.target.closest('[data-addch]')) { e.stopPropagation(); openChannelEditor(null); return; }
  const chI = e.target.closest('[data-ch]'); if (chI) { $('#app').classList.remove('nav'); renderChannel(chI.dataset.ch); return; }
  if (e.target.closest('[data-general]')) { $('#app').classList.remove('nav'); renderGeneral(); return; }
  const pi = e.target.closest('[data-pid]'); if (pi) { openBotChat(pi.dataset.pid); return; }
  const it = e.target.closest('.item[data-id]'); if (it) openAgent(it.dataset.id);
});
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); renderHome(); setTimeout(() => $('#input')?.focus(), 50); }
  if (e.key === 'Escape') { closePops(); document.querySelectorAll('.modal-bg.open').forEach(m => m.classList.remove('open')); $('#app').classList.remove('nav'); }
});

async function boot(reconnect) {
  const st = await api('/api/state');
  Object.assign(S, { followups: st.followups || [], watchers: st.watchers || [], goals: st.goals || [], suggestions: st.suggestions || [], stasks: st.stasks || { tasks: [] }, pending: st.pending || [], vault: st.vault || [], channels: st.channels || [], models: st.models, perms: st.permissionModes, efforts: st.efforts, agents: st.agents, schedules: st.schedules || [], personas: st.personas || [], caps: st.caps, usage: st.usage, workspaces: st.workspaces, home: st.home, me: st.me || {}, settings: st.settings || {}, claudeFound: st.claudeFound, slackManifest: st.slackManifest });
  if (!S.models.some(m => m.id === S.draft.model)) S.draft.model = S.models[0].id;
  renderUsage(); renderSettings();
  if (reconnect) { if (S.view === 'agent' && S.current) openAgent(S.current.id); else if (S.view === 'schedules') renderSchedules(); else if (S.view === 'persona') renderPersona(S.personaView); else renderList(); return; }
  if (S.settings?.onboarded === false && !$("#onb")?.classList.contains("open")) openOnboarding(0); // first run: the guide
  if (/^onb-\d$/.test(location.hash.slice(1))) openOnboarding(Number(location.hash.slice(5)));
  const h = location.hash.slice(1);
  if (h === 'schedules') renderSchedules();
  else if (h === 'board') renderBoard();
  else if (h.startsWith('p-') && personaOf(h.slice(2))) renderPersona(h.slice(2));
  else if (h.startsWith('ch-') && S.channels.some(c => c.id === h.slice(3))) renderChannel(h.slice(3));
  else if (h === 'artifacts') renderArtifacts();
  else if (h === 'activity') renderActivity();
  else if (h === 'memory') renderMemory();
  else if (h === 'general') renderGeneral();
  else if (h === 'settings') renderSettingsPage();
  else if (h === 'design') renderDesign();
  else if (h && S.agents.some(a => a.id === h)) openAgent(h);
  else renderHome();
}
boot().then(connect).catch(e => { document.body.innerHTML = `<div class="empty">השרת לא זמין: ${esc(e.message)}</div>`; });

/* ---------------- first-run guide: what this is → are you connected → pick your team → try it ---------------- */
const KEY_CONN = [['Gmail', '📧', 'מיילים'], ['Google Calendar', '📅', 'יומן'], ['Slack', '💬', 'סלאק'], ['Google Drive', '📁', 'מסמכים (Drive)']];
function keyConn() {
  const mcp = S.caps?.mcp || [];
  return KEY_CONN.map(([n, ic, he]) => { const x = mcp.find(m => m.name === 'claude.ai ' + n); return { n, ic, he, ok: x?.status === 'connected', known: !!x }; });
}
function keyConnHTML() {
  return `<div class="conn-key">${keyConn().map(c => `<div class="ck ${c.ok ? 'ok' : ''}"><span class="ci">${c.ic}</span><b>${c.he}</b><span>${c.ok ? '✓ מחובר' : 'לא מחובר'}</span></div>`).join('')}</div>`;
}
const ONB_BOTS = [
  { h: 'assistant', emoji: '🗂️', title: 'עוזר אישי', desc: 'מסכם מיילים, בודק ביומן ומכין טיוטות תשובה', try: 'מה חשוב לי היום במייל וביומן?' },
  { h: 'copy', emoji: '✍️', title: 'כותב', desc: 'הודעות, מיילים, פוסטים ותרגומים — בטון שלך', try: 'תכתוב לי הודעת תודה קצרה ללקוח' },
  { h: 'web', emoji: '🔍', title: 'חוקר', desc: 'מחפש ברשת, משווה מחירים ומסכם', try: 'תשווה לי בין 3 מכונות קפה עד ₪1,000' },
  { h: 'data', emoji: '📊', title: 'אנליסט', desc: 'עונה על שאלות עם מספרים ומראה אותם בגרף', try: 'כמה מיילים קיבלתי השבוע, לפי יום?' },
  { h: 'chief', emoji: '🧭', title: 'ראש מטה', desc: 'מקבל בקשה גדולה ומחלק אותה בין הבוטים', try: 'תכין לי תוכנית לשבוע הבא לפי היומן והמיילים' },
];
let onb = { step: 0, pick: null, made: [] };
function openOnboarding(step = 0) {
  onb = { step, pick: new Set(ONB_BOTS.filter(b => !S.personas.some(p => p.handle === b.h)).slice(0, 2).map(b => b.h)), made: [] };
  if (!$('#onb')) document.body.insertAdjacentHTML('beforeend', '<div id="onb" class="onb-bg"><div class="onb" id="onbCard"></div></div>');
  $('#onb').classList.add('open'); renderOnb();
}
function closeOnboarding() { $('#onb')?.classList.remove('open'); api('/api/settings', { method: 'POST', body: { onboarded: true } }).then(r => { S.settings = r.settings; }).catch(() => {}); if (S.view === 'home') renderHome(); }
function onbDots() { return `<div class="onb-dots">${[0, 1, 2, 3].map(i => `<i class="${i === onb.step ? 'on' : i < onb.step ? 'done' : ''}"></i>`).join('')}</div>`; }
function renderOnb() {
  const el = $('#onbCard'); if (!el) return;
  const face = (emoji, name, i) => avatarHTML({ id: 'onb' + i, emoji, name }, i === 1 ? 'working' : 'idle', 64);
  if (onb.step === 0) el.innerHTML = `${onbDots()}<div class="onb-faces">${face('🗂️', 'עוזר', 0)}${face('✍️', 'כותב', 1)}${face('🔍', 'חוקר', 2)}</div>
    <h1>ברוך הבא 👋</h1>
    <p class="onb-lead">כאן יש לך צוות קטן של עוזרים דיגיטליים — "בוטים". כותבים להם מה צריך, במילים פשוטות, והם עושים: קוראים מיילים, בודקים ביומן, כותבים, מחפשים ומסכמים.</p>
    <ul class="onb-points"><li><span>💬</span>מדברים איתם כמו בוואטסאפ</li><li><span>✋</span>לפני שהם שולחים משהו בשמך — הם תמיד מבקשים אישור</li><li><span>🙋</span>כשמשהו לא ברור — הם שואלים ולא מנחשים, וזוכרים את התשובה</li></ul>
    <div class="onb-acts"><button class="primary big" data-onb="next">בוא נתחיל</button><button class="ghost" data-onb="skip">דלג</button></div>`;
  else if (onb.step === 1) {
    const kc = keyConn(), claudeOk = S.claudeFound !== false;
    el.innerHTML = `${onbDots()}<h2>בודקים שהכל מחובר</h2><p class="onb-lead">הבוטים עובדים דרך חשבון ה‑Claude שלך. זה מה שמצאתי:</p>
      <div class="onb-checks">
        <div class="oc ${claudeOk ? 'ok' : 'bad'}"><span class="oi">${claudeOk ? '✓' : '✗'}</span><div><b>Claude במחשב</b><small>${claudeOk ? 'מותקן ומחובר — מעולה' : 'לא נמצא. צריך להתקין את Claude Code ולהתחבר פעם אחת. בקש עזרה ממי שהתקין לך את האפליקציה.'}</small></div></div>
        ${kc.map(c => `<div class="oc ${c.ok ? 'ok' : ''}"><span class="oi">${c.ok ? '✓' : c.ic}</span><div><b>${c.he}</b><small>${c.ok ? 'מחובר' : 'לא מחובר — הבוטים לא יוכלו לגשת ל' + c.he}</small></div>${c.ok ? '' : '<a class="mini" href="https://claude.ai/settings/connectors" target="_blank">לחבר</a>'}</div>`).join('')}
      </div>
      <small class="onb-note">לא חייבים הכל — אפשר להמשיך ולחבר אחר כך. אחרי שמחברים ב‑claude.ai, לחץ "בדוק שוב".</small>
      <div class="onb-acts"><button class="primary big" data-onb="next">המשך</button><button class="ghost" data-onb="recheck">בדוק שוב</button><button class="ghost" data-onb="back">חזרה</button></div>`;
  } else if (onb.step === 2) {
    el.innerHTML = `${onbDots()}<h2>מי יעבוד בשבילך?</h2><p class="onb-lead">בחר עם אילו בוטים להתחיל. אפשר להוסיף, לשנות ולמחוק אחר כך.</p>
      <div class="onb-bots">${ONB_BOTS.map(b => { const has = S.personas.some(p => p.handle === b.h); const on = has || onb.pick.has(b.h); return `<button type="button" class="ob ${on ? 'on' : ''} ${has ? 'has' : ''}" data-onb-bot="${b.h}" ${has ? 'disabled' : ''}><span class="oe">${b.emoji}</span><b>${b.title}</b><small>${b.desc}</small><span class="ock">${has ? 'כבר בצוות' : on ? '✓' : '+'}</span></button>`; }).join('')}</div>
      <div class="onb-acts"><button class="primary big" data-onb="create">${onb.pick.size ? `צור את הצוות (${onb.pick.size})` : 'המשך'}</button><button class="ghost" data-onb="back">חזרה</button></div>`;
  } else {
    const bots = ONB_BOTS.filter(b => S.personas.some(p => p.handle === b.h)).slice(0, 4);
    el.innerHTML = `${onbDots()}<h2>הצוות מוכן 🎉</h2><p class="onb-lead">נסה משימה ראשונה — לחץ על אחת:</p>
      <div class="onb-try">${bots.map(b => `<button type="button" data-onb-try="${b.h}"><span>${b.emoji}</span><b dir="auto">${esc(b.try)}</b><small>${b.title}</small></button>`).join('') || '<div class="hint-line">אין עדיין בוטים — אפשר להקים בוט במסך הבית.</div>'}</div>
      <div class="onb-map"><b>איפה מה:</b><span>🏠 <b>בית</b> — מה מחכה לך והצוות</span><span>🤖 <b>לחיצה על בוט</b> — שיחה איתו</span><span>✋ <b>צריך אותך</b> — שאלות ואישורים מהבוטים</span><span>⏰ <b>שגרות</b> — משימות שחוזרות לבד כל יום</span></div>
      <div class="onb-acts"><button class="primary big" data-onb="done">סיימתי, קדימה</button></div>`;
  }
}
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-onb],[data-onb-bot],[data-onb-try]'); if (!t || !t.closest('#onb')) return;
  if (t.dataset.onbBot) { const h = t.dataset.onbBot; onb.pick.has(h) ? onb.pick.delete(h) : onb.pick.add(h); return renderOnb(); }
  if (t.dataset.onbTry) {
    const p = S.personas.find(x => x.handle === t.dataset.onbTry), b = ONB_BOTS.find(x => x.h === t.dataset.onbTry);
    closeOnboarding(); if (!p) return;
    openBotChat(p.id); setTimeout(() => { const ta = $('#input'); if (ta) { ta.value = b.try; ta.dispatchEvent(new Event('input')); ta.focus(); } }, 150);
    return toast('לחץ על החץ כדי לשלוח ✨');
  }
  const k = t.dataset.onb;
  if (k === 'skip' || k === 'done') return closeOnboarding();
  if (k === 'next') { onb.step++; return renderOnb(); }
  if (k === 'back') { onb.step--; return renderOnb(); }
  if (k === 'recheck') { t.innerHTML = '<i class="spin"></i>'; try { const r = await api('/api/capabilities?refresh=1'); S.caps = r.caps; } catch {} return renderOnb(); }
  if (k === 'create') {
    t.disabled = true; t.innerHTML = '<i class="spin"></i> מקים את הצוות…';
    for (const h of onb.pick) {
      const tp = PERSONA_TEMPLATES.find(x => x.handle === h); if (!tp || S.personas.some(p => p.handle === h)) continue;
      try { const r = await api('/api/personas', { method: 'POST', body: { ...tp } }); S.personas.push(r.persona); } catch (er) { toast(er.message); }
    }
    renderList(); onb.step = 3; return renderOnb();
  }
});

/* ---------------- search everything (⌘K) ---------------- */
function openSearch() {
  if (!$('#searchModal')) {
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-bg" id="searchModal"><div class="modal srch"><div class="srch-in">🔍<input id="srchQ" dir="auto" placeholder="חיפוש בכל השיחות, הבוטים והקבוצות…" autocomplete="off"><kbd>Esc</kbd></div><div id="srchRes" class="srch-res"></div></div></div>`);
    const m = $('#searchModal');
    m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); });
    let tm = null;
    $('#srchQ').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(runSearch, 180); });
    $('#srchQ').addEventListener('keydown', e => {
      if (e.key === 'Escape') m.classList.remove('open');
      const items = [...document.querySelectorAll('#srchRes [data-sr]')]; if (!items.length) return;
      const cur = items.findIndex(x => x.classList.contains('on'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((x, i) => x.classList.toggle('on', i === n)); items[n].scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'Enter') { e.preventDefault(); (items[cur] || items[0]).click(); }
    });
    $('#srchRes').addEventListener('click', e => {
      const b = e.target.closest('[data-sr]'); if (!b) return;
      m.classList.remove('open');
      const [k, id] = b.dataset.sr.split(':');
      if (k === 'p') openBotChat(id); else if (k === 'c') renderChannel(id); else openAgent(id);
    });
  }
  $('#searchModal').classList.add('open');
  const q = $('#srchQ'); q.value = ''; $('#srchRes').innerHTML = searchHint(); setTimeout(() => q.focus(), 30);
}
function searchHint() { return `<div class="srch-hint">אפשר לחפש מילה, שם של קמפיין, לקוח, מספר — כל מה שנאמר בשיחות עם הבוטים.</div>${byRecent(S.personas).slice(0, 4).map(p => `<button data-sr="p:${p.id}" class="sr">${personaAvatar(p, 24)}<span class="sr-t" dir="auto"><b>${esc(p.name)}</b><small>${esc(roleLine(p))}</small></span></button>`).join('')}`; }
async function runSearch() {
  const q = $('#srchQ')?.value.trim() || '';
  const el = $('#srchRes'); if (!el) return;
  if (q.length < 2) { el.innerHTML = searchHint(); return; }
  let r; try { r = await api('/api/search?q=' + encodeURIComponent(q)); } catch (er) { el.innerHTML = `<div class="srch-hint">${esc(er.message)}</div>`; return; }
  if (($('#srchQ')?.value.trim() || '') !== q) return;
  const mark = t => { let h = esc(t); for (const w of [q, ...q.split(/\s+/)].filter(x => x.length >= 2)) h = h.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), x => `<mark>${x}</mark>`); return h; };
  const bots = r.bots.map(personaOf).filter(Boolean).map(p => `<button data-sr="p:${p.id}" class="sr">${personaAvatar(p, 24)}<span class="sr-t" dir="auto"><b>${mark(p.name)}</b><small>${esc(roleLine(p))}</small></span><span class="sr-k">בוט</span></button>`).join('');
  const hits = r.hits.map(h => { const p = personaOf(h.personaId), ch = h.channelId && S.channels.find(c => c.id === h.channelId); const key = !h.agentId ? `c:${h.channelId}` : `a:${h.agentId}`;
    return `<button data-sr="${key}" class="sr">${p ? personaAvatar(p, 24) : '<span class="sr-g">#</span>'}<span class="sr-t" dir="auto"><b>${esc(p ? p.name : ch ? '#' + ch.name : h.title)}${ch && p ? ` <small style="display:inline">· #${esc(ch.name)}</small>` : ''}</b><small>${h.who === 'user' ? 'אתה: ' : ''}${mark(h.snippet)}</small></span><span class="sr-k">${fmtWhen(h.ts)}</span></button>`; }).join('');
  el.innerHTML = (bots ? `<div class="srch-sec">בוטים</div>${bots}` : '') + (hits ? `<div class="srch-sec">בשיחות</div>${hits}` : '') || `<div class="srch-hint">לא נמצא כלום עבור "${esc(q)}".</div>`;
  el.querySelector('[data-sr]')?.classList.add('on');
}
