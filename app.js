const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const rs = n => 'Rs. ' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = d => d ? String(d).slice(0, 10).split('-').reverse().join('-') : '';
const clone = o => JSON.parse(JSON.stringify(o));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const isTouch = navigator.maxTouchPoints > 1;
const NARROW_Q = '(max-width:1000px)';
const narrow = () => matchMedia(NARROW_Q).matches;
const thumbOf = p => p.replace(/\.jpg$/, '_t.jpg');
const WA_ICON = '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-3.3-.8-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.4.6-.4.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l2 .9c.3.1.4.2.5.3.1.2.1.6-.1 1.1z"/></svg>';
const MARK = '===== BACKUP DATA (do not edit below this line) =====';
const CACHE_KEY = 'inkpoint_online_cache';
const OLD_KEY = 'inkpoint_billing';
const COLS = ['id', 'created_at', 'bill_no', 'type', 'date', 'name', 'mobile', 'reference', 'work', 'description', 'artist', 'amount', 'discount', 'paid', 'pay_mode', 'quote', 'follow', 'reminded_on', 'reminder_done', 'converted_to', 'photo', 'photo_archived', 'source'];
const DEFAULT_SETTINGS = {
  studio: { name: 'INKPOINT TATTOO', address: '', phone: '' },
  artists: [], works: ['Tattoo', 'Piercing', 'Studs'],
  references: ['Instagram', 'Google', 'Walk-in', 'Friend / Referral', 'Old Customer', 'WhatsApp', 'Facebook'],
  lastBackup: null, pinHash: null, pinSalt: null, duesDay: 1
};

/* ---------- Supabase layer ---------- */
function makeApi() {
  const cfg = window.INK_CONFIG;
  const sb = supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
  return {
    async session() { return (await sb.auth.getSession()).data.session; },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signOut() { await sb.auth.signOut(); },
    async changePassword(password) { ok(await sb.auth.updateUser({ password })); },
    async sendEmailCode(email) { ok(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })); },
    async verifyEmailCode(email, token) { ok(await sb.auth.verifyOtp({ email, token, type: 'email' })); },
    async loadEntries() {
      let all = [];
      for (let from = 0; ; from += 1000) {
        const d = ok(await sb.from('entries').select('*').order('created_at').range(from, from + 999));
        all = all.concat(d);
        if (d.length < 1000) break;
      }
      return all;
    },
    async saveEntry(row) { return ok(await sb.from('entries').upsert(row).select().single()); },
    async saveEntries(rows) { for (const c of chunks(rows, 500)) ok(await sb.from('entries').upsert(c)); },
    async deleteEntry(id) { ok(await sb.from('entries').delete().eq('id', id)); },
    async nextBillNo() { return ok(await sb.rpc('next_bill_no')); },
    async syncBillSeq() { ok(await sb.rpc('sync_bill_seq')); },
    async loadSettings() { const d = ok(await sb.from('settings').select('data').eq('id', 1).maybeSingle()); return d && d.data; },
    async saveSettings(data) { ok(await sb.from('settings').upsert({ id: 1, data })); },
    async uploadPhoto(path, blob) { ok(await sb.storage.from('photos').upload(path, blob, { upsert: true, contentType: 'image/jpeg' })); },
    async photoUrls(paths) {
      const m = {};
      for (const c of chunks(paths, 100)) ok(await sb.storage.from('photos').createSignedUrls(c, 3600)).forEach(x => { if (x.signedUrl) m[x.path] = x.signedUrl; });
      return m;
    },
    async downloadPhoto(path) { return ok(await sb.storage.from('photos').download(path)); },
    async deletePhotos(paths) { for (const c of chunks(paths, 900)) ok(await sb.storage.from('photos').remove(c)); }
  };
}

/* ---------- State ---------- */
let api = null, S = clone(DEFAULT_SETTINGS), E = [], user = null, lastRefresh = 0, uiReady = false;
const cacheSave = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ S, E })); } catch (e) {} };
const cacheLoad = () => { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY)); if (c) { S = Object.assign(clone(DEFAULT_SETTINGS), c.S); E = c.E || []; } } catch (e) {} };
const toRow = e => { const r = {}; COLS.forEach(k => { if (e[k] !== undefined) r[k] = e[k]; }); return r; };
const putLocal = row => { const i = E.findIndex(x => x.id === row.id); if (i >= 0) E[i] = row; else E.push(row); };

/* ---------- UI helpers ---------- */
function show(id) { ['loadingScreen', 'setupScreen', 'loginScreen', 'appScreen'].forEach(s => $('#' + s).style.display = s === id ? (s === 'appScreen' ? 'block' : 'flex') : 'none'); }
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.style.background = bad ? 'var(--danger)' : 'var(--accent)'; t.style.color = bad ? '#fff' : '#000'; t.style.display = 'block';
  clearTimeout(t._t); t._t = setTimeout(() => t.style.display = 'none', bad ? 3500 : 2200);
}
let busyCount = 0;
function busy(msg) { busyCount++; $('#busyText').textContent = msg || 'Please wait...'; $('#busy').style.display = 'flex'; }
function busyText(msg) { $('#busyText').textContent = msg; }
function unbusy() { busyCount = Math.max(0, busyCount - 1); if (!busyCount) $('#busy').style.display = 'none'; }
function errMsg(e) {
  const m = (e && (e.message || e.error_description || String(e))) || 'Something went wrong';
  if (!navigator.onLine || /failed to fetch|network|load failed/i.test(m)) return 'No internet. Connect and try again.';
  if (/jwt|session|not authenticated/i.test(m)) return 'Login expired. Please logout and login again.';
  return m;
}
function setSync(online) { $('#sync').classList.toggle('off', !online); $('#sync span').textContent = online ? 'Online' : 'Offline'; }

function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function askShare(file) {
  $('#shareText').textContent = file.name + ' is ready.';
  $('#shareModal').style.display = 'flex';
  $('#shareGo').onclick = async () => {
    $('#shareModal').style.display = 'none';
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') download(file, file.name); }
  };
}
$('#shareCancel').onclick = () => $('#shareModal').style.display = 'none';
async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (isTouch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; if (e.name === 'NotAllowedError') { askShare(file); return; } }
  }
  download(blob, name);
}

/* ---------- Photos ---------- */
function loadImage(blob) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(u); res(img); };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Could not read this photo')); };
    img.src = u;
  });
}
async function compress(blob, max, q) {
  const img = await loadImage(blob);
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Photo error')), 'image/jpeg', q));
}
const urlCache = {};
async function getUrls(paths) {
  const now = Date.now(), need = [...new Set(paths)].filter(p => !urlCache[p] || urlCache[p].exp < now);
  if (need.length) { const m = await api.photoUrls(need); for (const p in m) urlCache[p] = { url: m[p], exp: now + 50 * 60e3 }; }
  const out = {}; paths.forEach(p => { if (urlCache[p]) out[p] = urlCache[p].url; }); return out;
}
async function fillThumbs(root) {
  const imgs = [...root.querySelectorAll('img[data-thumb]')]; if (!imgs.length) return;
  try { const m = await getUrls(imgs.map(i => i.dataset.thumb)); imgs.forEach(i => { if (m[i.dataset.thumb]) i.src = m[i.dataset.thumb]; }); } catch (e) {}
}
async function openPhoto(path) {
  busy('Loading photo...');
  try { const m = await getUrls([path]); if (!m[path]) throw new Error('Photo not found'); $('#photoBig').src = m[path]; $('#photoModal').style.display = 'flex'; }
  catch (e) { toast(errMsg(e), true); } finally { unbusy(); }
}
$('#photoClose').onclick = () => { $('#photoModal').style.display = 'none'; $('#photoBig').src = ''; };
$('#photoModal').onclick = ev => { if (ev.target.id === 'photoModal') $('#photoClose').click(); };
const thumbHtml = e => e.photo
  ? `<img class="thumb" data-thumb="${esc(thumbOf(e.photo))}" data-act="photo" data-id="${e.id}" alt="">`
  : e.photo_archived ? '<div class="nothumb">in<br>backup</div>' : '<div class="nothumb">—</div>';

/* ---------- Calculations ---------- */
function calc(e) {
  if (e.type === 'inquiry') return { total: 0, paid: 0, due: 0, status: e.converted_to ? 'Converted' : 'Inquiry' };
  const total = Math.max(0, (Number(e.amount) || 0) - (Number(e.discount) || 0));
  const paid = Number(e.paid) || 0, due = Math.max(0, total - paid);
  return { total, paid, due, status: due <= 0 ? 'Paid' : paid > 0 ? 'Partial' : 'Pending' };
}
const badgeCls = s => ({ Paid: 'b-paid', Partial: 'b-partial', Pending: 'b-pending', Inquiry: 'b-inq', Converted: 'b-conv' }[s]);
const sortList = l => l.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.created_at).localeCompare(String(b.created_at)));

/* ---------- Boot ---------- */
async function boot() {
  const cfg = window.INK_CONFIG || {};
  if (!window.__MOCK_API__ && (!cfg.url || !cfg.key || /PASTE_/.test(cfg.url + cfg.key))) { show('setupScreen'); return; }
  try { api = window.__MOCK_API__ || makeApi(); } catch (e) { show('setupScreen'); return; }
  let session = null;
  try { session = await api.session(); } catch (e) {}
  if (!session) { show('loginScreen'); return; }
  user = session.user;
  await enterApp();
}
$('#loginForm').addEventListener('submit', ev => { ev.preventDefault(); doLogin(); });
async function doLogin() {
  const email = $('#lEmail').value.trim(), pw = $('#lPass').value;
  $('#loginErr').textContent = '';
  if (!email || !pw) { $('#loginErr').textContent = 'Enter email and password'; return; }
  $('#loginBtn').disabled = true; $('#loginBtn').textContent = 'Logging in...';
  try { await api.signIn(email, pw); user = (await api.session()).user; $('#lPass').value = ''; await enterApp(); }
  catch (e) { $('#loginErr').textContent = /invalid/i.test(e.message || '') ? 'Wrong email or password' : errMsg(e); }
  finally { $('#loginBtn').disabled = false; $('#loginBtn').textContent = 'Login'; }
}
async function enterApp() {
  cacheLoad(); show('appScreen');
  if (!uiReady) { uiReady = true; resetForm(); }
  $('#userEmail').textContent = user && user.email || '';
  renderAll();
  await refresh(E.length > 0);
  checkOldData(false);
}
async function refresh(silent) {
  if (!silent) busy('Loading...');
  try {
    const [s, e] = await Promise.all([api.loadSettings(), api.loadEntries()]);
    const before = JSON.stringify([S, E]);
    if (s) S = Object.assign(clone(DEFAULT_SETTINGS), s); else await api.saveSettings(S);
    const changed = JSON.stringify([S, e]) !== before;
    E = e; lastRefresh = Date.now(); cacheSave(); setSync(true);
    if (changed || !silent) renderAll();
  } catch (err) { setSync(false); if (!silent) toast(errMsg(err), true); }
  finally { if (!silent) unbusy(); }
}
$('#refreshBtn').onclick = () => refresh(false);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && user && Date.now() - lastRefresh > 30000) refresh(true); });
addEventListener('online', () => user && refresh(true));
addEventListener('offline', () => setSync(false));
setInterval(() => { if (user && document.visibilityState === 'visible' && !saving && !busyCount) refresh(true); }, 60000);

function renderAll() {
  refreshSelects(); renderStats(); renderReminders(); renderQR(); renderDues(); updateLabels();
  if ($('#tab-sales').classList.contains('active')) renderSales();
  if ($('#tab-records').classList.contains('active')) renderRecords();
  if ($('#tab-settings').classList.contains('active')) renderSettings();
  if ($('#tab-excel').classList.contains('active')) renderExcelTab();
}

/* ---------- Tabs ---------- */
$$('nav button').forEach(b => b.onclick = async () => {
  if (b.dataset.tab === 'sales' && !(await unlock('Enter the 4-digit PIN to open Sales'))) return;
  showTab(b.dataset.tab);
});
function showTab(name) {
  $$('nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
  $$('.tab').forEach(x => x.classList.toggle('active', x.id === 'tab-' + name));
  $('#topStats').style.display = name === 'sales' || name === 'records' ? 'none' : '';
  if (name === 'records') renderRecords();
  if (name === 'settings') renderSettings();
  if (name === 'excel') renderExcelTab();
  if (name === 'sales') renderSales();
  if (name === 'entry') { renderReminders(); renderQR(); }
  scrollTo(0, 0);
}

/* ---------- Stats & reminders ---------- */
function renderStats() {
  const t = today(), todays = E.filter(e => e.date === t), sales = todays.filter(e => e.type === 'sale');
  $('#sSales').textContent = money(sales.reduce((s, e) => s + calc(e).total, 0));
  $('#sCollected').textContent = money(sales.reduce((s, e) => s + calc(e).paid, 0));
  $('#sCustomers').textContent = sales.length;
  $('#sInquiries').textContent = todays.filter(e => e.type === 'inquiry').length;
  const old = !S.lastBackup || (Date.now() - S.lastBackup) > 7 * 864e5;
  $('#backupBanner').style.display = E.length && old ? 'block' : 'none';
}
function renderReminders() {
  const t = today();
  const list = E.filter(e => e.type === 'inquiry' && !e.converted_to && e.follow && e.follow <= t && e.reminded_on !== t && !e.reminder_done);
  $('#remCard').style.display = list.length ? 'block' : 'none';
  $('#remRows').innerHTML = list.map(e => `<tr class="remrow">
    <td><b>${esc(e.name)}</b><br><small class="muted">${esc(e.mobile)}</small></td>
    <td>${esc(e.work)}${e.description ? '<br><small class="muted">' + esc(e.description) + '</small>' : ''}</td>
    <td class="muted">Asked ${fmtDate(e.date)}</td>
    <td><div class="acts" style="justify-content:flex-end">
      <button class="wa" title="WhatsApp" data-act="wa" data-id="${e.id}">${WA_ICON}</button>
      <button class="btn sm" data-act="conv" data-id="${e.id}">→ Sale</button>
      <button class="btn sec sm" data-act="done" data-id="${e.id}">Done</button></div></td></tr>`).join('');
}

function lastDuesDate() {
  const t = new Date(today() + 'T00:00:00'), want = Number(S.duesDay ?? 1);
  while (t.getDay() !== want) t.setDate(t.getDate() - 1);
  return isoOf(t);
}
function duesGroups() {
  const since = lastDuesDate(), g = {};
  E.filter(e => e.type === 'sale' && calc(e).due > 0).forEach(e => { (g[e.mobile] = g[e.mobile] || []).push(e); });
  return Object.values(g).map(list => {
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const last = list.reduce((m, e) => e.reminded_on && e.reminded_on > m ? e.reminded_on : m, '');
    return { list, name: list[list.length - 1].name, mobile: list[0].mobile, total: list.reduce((s, e) => s + calc(e).due, 0), sent: last >= since };
  }).sort((a, b) => b.total - a.total);
}
function renderDues() {
  const groups = duesGroups(), todo = groups.filter(g => !g.sent);
  $('#duesCard').style.display = todo.length ? 'block' : 'none';
  if (!todo.length) return;
  $('#duesSub').textContent = `${todo.length} customer${todo.length > 1 ? 's' : ''} to remind · ${money(todo.reduce((s, g) => s + g.total, 0))} pending in total`;
  $('#duesRows').innerHTML = todo.map(g => `<tr class="remrow">
    <td><b>${esc(g.name)}</b><br><small class="muted">${esc(g.mobile)}</small></td>
    <td>${g.list.map(e => `${esc(e.bill_no)} <small class="muted">${fmtDate(e.date)}</small>`).join('<br>')}</td>
    <td class="num"><b>${money(g.total)}</b></td>
    <td><div class="acts" style="justify-content:flex-end">
      <button class="wa" title="Send WhatsApp reminder" data-dues="${esc(g.mobile)}">${WA_ICON}</button>
      <button class="btn sec sm" data-dues-skip="${esc(g.mobile)}">Skip</button></div></td></tr>`).join('');
}
async function markDues(mobile) {
  const rows = E.filter(e => e.type === 'sale' && e.mobile === mobile && calc(e).due > 0).map(e => toRow(Object.assign({}, e, { reminded_on: today() })));
  rows.forEach(putLocal); cacheSave(); renderDues();
  try { await api.saveEntries(rows); } catch (e) { toast(errMsg(e), true); }
}
function sendDues(mobile) {
  const g = duesGroups().find(x => x.mobile === mobile); if (!g) return;
  const lines = g.list.map(e => { const c = calc(e); return `Bill ${e.bill_no} (${fmtDate(e.date)}): Total Rs. ${c.total}, Paid Rs. ${c.paid}, Remaining Rs. ${c.due}`; }).join('\n');
  const msg = `Hi ${g.name}, this is ${S.studio.name}. This is a gentle reminder about your pending payment.\n\n${lines}${g.list.length > 1 ? `\n\nTotal remaining: Rs. ${g.total}` : ''}\n\nYou can pay at the studio or ask us for UPI details. Thank you!`;
  window.open(`https://wa.me/91${g.mobile}?text=${encodeURIComponent(msg)}`, '_blank');
  markDues(mobile);
}
$('#duesRows').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.dues) sendDues(b.dataset.dues);
  if (b.dataset.duesSkip) markDues(b.dataset.duesSkip);
});
$('#duesNext').onclick = () => { const g = duesGroups().find(x => !x.sent); if (g) sendDues(g.mobile); };

function renderQR() {
  const t = today();
  const list = E.filter(e => e.source === 'qr' && e.type === 'inquiry' && e.date === t && !e.converted_to)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  $('#qrCard').style.display = list.length ? 'block' : 'none';
  $('#qrRows').innerHTML = list.map(e => `<tr class="remrow">
    <td><b>${esc(e.name)}</b><br><small class="muted">${esc(e.mobile)}</small></td>
    <td>${esc(e.work || '-')}<br><small class="muted">${esc(e.reference || '')}</small></td>
    <td class="muted">${new Date(e.created_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</td>
    <td><div class="acts" style="justify-content:flex-end">
      <button class="wa" title="WhatsApp" data-act="wa" data-id="${e.id}">${WA_ICON}</button>
      <button class="btn sm" data-act="conv" data-id="${e.id}">→ Sale</button>
      <button class="btn sec sm" data-act="edit" data-id="${e.id}">Edit</button></div></td></tr>`).join('');
}

/* ---------- WhatsApp ---------- */
function sendWA(e) {
  const studio = S.studio.name;
  let msg;
  if (e.type === 'inquiry') {
    msg = `Hi ${e.name}, this is ${studio}. You had asked about ${e.work}${e.description ? ' (' + e.description + ')' : ''}. Would you like to book a slot? Just reply here and we will fix a time for you.`;
  } else {
    const c = calc(e);
    msg = `Hi ${e.name}, thank you for visiting ${studio}!\nBill No: ${e.bill_no}\nWork: ${e.work}${e.description ? ' - ' + e.description : ''}\nTotal: Rs. ${c.total}\nPaid: Rs. ${c.paid}` +
      (c.due > 0 ? `\nBalance Due: Rs. ${c.due}` : '') + `\n\nPlease follow the aftercare instructions. See you again!`;
  }
  window.open(`https://wa.me/91${e.mobile}?text=${encodeURIComponent(msg)}`, '_blank');
  if (e.type === 'inquiry') updateEntry(e, { reminded_on: today() }, true);
}
async function updateEntry(e, changes, quiet) {
  const row = Object.assign({}, e, changes);
  try { const saved = await api.saveEntry(toRow(row)); putLocal(saved); cacheSave(); renderAll(); return saved; }
  catch (err) { if (!quiet) toast(errMsg(err), true); return null; }
}

/* ---------- Entry form ---------- */
let form = {};
function fillSelect(el, list, placeholder) {
  const v = el.value;
  el.innerHTML = (placeholder ? `<option value="">${placeholder}</option>` : '') + list.map(x => `<option>${esc(x)}</option>`).join('');
  if (list.includes(v)) el.value = v;
}
function refreshSelects() {
  fillSelect($('#fRef'), S.references, '-- Select --');
  fillSelect($('#fWork'), S.works, '-- Select --');
  fillSelect($('#fArtist'), S.artists, S.artists.length ? '-- Select --' : 'Add artists in Settings');
}
function setType(type) {
  form.type = type;
  $('#tSale').classList.toggle('on', type === 'sale');
  $('#tInq').classList.toggle('on', type === 'inquiry');
  $('#tInq').classList.toggle('inq', type === 'inquiry');
  $('#saleFields').style.display = type === 'sale' ? 'grid' : 'none';
  $('#inqFields').style.display = type === 'inquiry' ? 'grid' : 'none';
  $('#savePdfBtn').style.display = type === 'sale' ? '' : 'none';
  updateLabels();
}
$('#tSale').onclick = () => setType('sale');
$('#tInq').onclick = () => setType('inquiry');

function updateLabels() {
  const e = form.editingId && E.find(x => x.id === form.editingId);
  $('#billNoLabel').textContent = e && e.bill_no ? 'Bill No: ' + e.bill_no : '';
  if (form.type === 'sale') {
    const c = calc({ type: 'sale', amount: $('#fAmount').value, discount: $('#fDiscount').value, paid: $('#fPaid').value });
    $('#totalLine').innerHTML = `Total: ${money(c.total)}` + (c.due > 0 && c.total ? ` <span class="badge b-pending" style="font-size:12px">Due ${money(c.due)}</span>` : '');
  } else $('#totalLine').innerHTML = '';
}
['#fAmount', '#fDiscount', '#fPaid'].forEach(id => $(id).addEventListener('input', updateLabels));

$('#fMobile').addEventListener('input', () => {
  let m = $('#fMobile').value.replace(/\D/g, '');
  if (m.length > 10 && m.startsWith('91')) m = m.slice(2); else if (m.length > 10 && m.startsWith('0')) m = m.slice(1);
  m = m.slice(0, 10);
  $('#fMobile').value = m;
  const hint = $('#mobileHint'); hint.className = 'hint'; hint.textContent = '';
  if (m.length !== 10) return;
  const past = E.filter(e => e.mobile === m && e.id !== form.editingId).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (!past.length) { hint.textContent = 'New customer'; return; }
  if (!$('#fName').value) $('#fName').value = past[0].name;
  if (!$('#fRef').value) $('#fRef').value = past[0].reference || '';
  hint.textContent = `Came before: ${past.filter(e => e.type === 'sale').length} visit(s), ${past.filter(e => e.type === 'inquiry').length} inquiry(s)`;
});

function setPreview(src, path) {
  $('#photoPrev').style.display = src || path ? 'flex' : 'none';
  $('#photoBtn').textContent = src || path ? '📷 Change' : '📷 Add Photo';
  const img = $('#photoPrevImg'); img.removeAttribute('src'); img.dataset.full = path || '';
  if (src) img.src = src;
  else if (path) getUrls([thumbOf(path)]).then(m => { if (m[thumbOf(path)]) img.src = m[thumbOf(path)]; }).catch(() => {});
}
$('#photoBtn').onclick = () => $('#fPhotoInput').click();
$('#fPhotoInput').onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (!f) return;
  busy('Preparing photo...');
  try {
    form.photoBlob = await compress(f, 1280, 0.7);
    form.thumbBlob = await compress(f, 240, 0.6);
    form.photoRemoved = false;
    setPreview(URL.createObjectURL(form.thumbBlob));
  } catch (e) { toast(errMsg(e), true); } finally { unbusy(); }
};
$('#photoRemove').onclick = () => { form.photoBlob = form.thumbBlob = null; form.photoRemoved = true; setPreview(null); };
$('#photoPrevImg').onclick = () => {
  if (form.photoBlob) { $('#photoBig').src = URL.createObjectURL(form.photoBlob); $('#photoModal').style.display = 'flex'; }
  else if ($('#photoPrevImg').dataset.full) openPhoto($('#photoPrevImg').dataset.full);
};

function resetForm() {
  form = { type: 'sale', editingId: null, convertFrom: null, photoBlob: null, thumbBlob: null, photoRemoved: false };
  ['#fMobile', '#fName', '#fDesc', '#fAmount', '#fDiscount', '#fPaid', '#fQuote', '#fFollow', '#fRef', '#fWork', '#fArtist'].forEach(id => $(id).value = '');
  $('#fDate').value = today(); $('#fPayMode').value = 'Cash';
  if (S.artists.length === 1) $('#fArtist').value = S.artists[0];
  $('#mobileHint').textContent = ''; $('#editLabel').textContent = '';
  setPreview(null); setType('sale');
}
$('#clearBtn').onclick = resetForm;

let saving = false;
async function saveEntry(pdf) {
  if (saving) return;
  const mobile = $('#fMobile').value.trim(), name = $('#fName').value.trim();
  if (!/^\d{10}$/.test(mobile)) { $('#mobileHint').className = 'hint err'; $('#mobileHint').textContent = 'Enter 10 digit number'; $('#fMobile').focus(); return; }
  if (!name) { toast('Enter name', true); $('#fName').focus(); return; }
  if (!$('#fWork').value) { toast('Select work', true); return; }
  if (form.type === 'sale') {
    if (!(Number($('#fAmount').value) > 0)) { toast('Enter amount', true); $('#fAmount').focus(); return; }
    if (S.artists.length && !$('#fArtist').value) { toast('Select artist', true); return; }
  }
  const data = {
    type: form.type, date: $('#fDate').value || today(), name, mobile, reference: $('#fRef').value,
    work: $('#fWork').value, description: $('#fDesc').value.trim(), artist: $('#fArtist').value
  };
  if (form.type === 'sale') Object.assign(data, { amount: Number($('#fAmount').value) || 0, discount: Number($('#fDiscount').value) || 0, paid: Number($('#fPaid').value) || 0, pay_mode: $('#fPayMode').value, quote: null, follow: null });
  else Object.assign(data, { amount: 0, discount: 0, paid: 0, pay_mode: '', quote: $('#fQuote').value ? Number($('#fQuote').value) : null, follow: $('#fFollow').value || null });

  saving = true; busy('Saving...');
  try {
    const existing = form.editingId && E.find(e => e.id === form.editingId);
    const row = existing ? Object.assign({}, existing) : { id: newId(), created_at: new Date().toISOString(), bill_no: null, photo: null, photo_archived: false, reminder_done: false };
    if (existing && data.follow !== existing.follow) row.reminder_done = false;
    Object.assign(row, data);
    if (row.type === 'sale' && !row.bill_no) row.bill_no = await api.nextBillNo();
    if (form.photoBlob) {
      busyText('Uploading photo...');
      const path = row.id + '.jpg';
      await api.uploadPhoto(path, form.photoBlob);
      await api.uploadPhoto(thumbOf(path), form.thumbBlob);
      delete urlCache[path]; delete urlCache[thumbOf(path)];
      row.photo = path; row.photo_archived = false;
    } else if (form.photoRemoved && row.photo) {
      await api.deletePhotos([row.photo, thumbOf(row.photo)]).catch(() => {});
      row.photo = null;
    }
    const saved = await api.saveEntry(toRow(row));
    putLocal(saved);
    if (form.convertFrom) {
      const src = E.find(e => e.id === form.convertFrom);
      if (src) { const s2 = await api.saveEntry(toRow(Object.assign({}, src, { converted_to: saved.bill_no }))); putLocal(s2); }
    }
    cacheSave(); setSync(true);
    toast(saved.type === 'sale' ? `Saved ${saved.bill_no}` : 'Inquiry saved');
    resetForm(); renderAll();
    if (pdf && saved.type === 'sale') makePDF(saved);
  } catch (e) { toast(errMsg(e), true); }
  finally { saving = false; unbusy(); }
}
$('#saveBtn').onclick = () => saveEntry(false);
$('#savePdfBtn').onclick = () => saveEntry(true);

function loadIntoForm(e, convert) {
  showTab('entry');
  form = { type: convert ? 'sale' : e.type, editingId: convert ? null : e.id, convertFrom: convert ? e.id : null, photoBlob: null, thumbBlob: null, photoRemoved: false };
  $('#fMobile').value = e.mobile; $('#fName').value = e.name; $('#fRef').value = e.reference || '';
  $('#fWork').value = e.work || ''; $('#fDesc').value = e.description || ''; $('#fArtist').value = e.artist || '';
  $('#fDate').value = convert ? today() : e.date;
  $('#fAmount').value = convert ? (e.quote || '') : (e.amount || '');
  $('#fDiscount').value = convert ? '' : (Number(e.discount) || ''); $('#fPaid').value = convert ? '' : (Number(e.paid) || '');
  $('#fPayMode').value = e.pay_mode || 'Cash'; $('#fQuote').value = e.quote || ''; $('#fFollow').value = e.follow || '';
  $('#mobileHint').textContent = '';
  $('#editLabel').textContent = convert ? 'Making bill from inquiry' : 'Editing entry';
  setPreview(null, convert ? null : e.photo);
  setType(form.type);
}

/* ---------- Records ---------- */
$('#rType').addEventListener('input', renderRecords);
$('#rSearch').addEventListener('input', async () => {
  if ($('#rSearch').value.trim() && isLocked() && !(await unlock('Enter the 4-digit PIN to search all dates'))) $('#rSearch').value = '';
  renderRecords();
});
let lastRange = ['', ''];
['#rFrom', '#rTo'].forEach(id => $(id).addEventListener('change', async () => {
  const f = $('#rFrom').value, t = $('#rTo').value;
  const d = f && f === t ? f : f || t ? 'range' : 'all';
  if (needsPin(d) && !(await unlock())) { $('#rFrom').value = lastRange[0]; $('#rTo').value = lastRange[1]; return; }
  recDay = d; renderRecords();
}));
let recDay = null;
const isoOf = dt => { const p = n => String(n).padStart(2, '0'); return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`; };
const shiftDay = (d, n) => { const dt = new Date(d + 'T00:00:00'); dt.setDate(dt.getDate() + n); return isoOf(dt); };
let recMode = 'day', unlockedUntil = 0;
const UNLOCK_MS = 5 * 60 * 1000;
const curMonth = () => today().slice(0, 7);
const monthRange = m => { const [y, mm] = m.split('-').map(Number); return [m + '-01', `${m}-${String(new Date(y, mm, 0).getDate()).padStart(2, '0')}`]; };
const shiftMonth = (m, n) => { let [y, mm] = m.split('-').map(Number); mm += n; while (mm < 1) { mm += 12; y--; } while (mm > 12) { mm -= 12; y++; } return `${y}-${String(mm).padStart(2, '0')}`; };
const monthName = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const isLocked = () => !!S.pinHash && Date.now() > unlockedUntil;
const olderThanMonth = from => !from || from < curMonth() + '-01';
const needsPin = d => !!d && d !== today();
async function hashPin(pin, salt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
let pinFails = 0, pinBlockedUntil = 0;
function unlock(sub) {
  if (!isLocked()) return Promise.resolve(true);
  return new Promise(resolve => {
    const m = $('#pinModal'), inp = $('#pinInput'), err = $('#pinErr');
    $('#pinSub').textContent = sub || 'Enter the 4-digit PIN to see these totals';
    inp.value = ''; err.textContent = ''; m.style.display = 'flex'; setTimeout(() => inp.focus(), 50);
    const done = ok => { m.style.display = 'none'; inp.oninput = null; $('#pinOk').onclick = $('#pinCancel').onclick = null; resolve(ok); };
    const check = async () => {
      if (Date.now() < pinBlockedUntil) { err.textContent = `Too many tries. Wait ${Math.ceil((pinBlockedUntil - Date.now()) / 1000)} seconds.`; return; }
      if (!/^\d{4}$/.test(inp.value)) { err.textContent = 'Enter 4 digits'; return; }
      if (await hashPin(inp.value, S.pinSalt) === S.pinHash) { pinFails = 0; unlockedUntil = Date.now() + UNLOCK_MS; done(true); }
      else {
        pinFails++; inp.value = '';
        if (pinFails >= 5) { pinFails = 0; pinBlockedUntil = Date.now() + 30000; err.textContent = 'Too many tries. Wait 30 seconds.'; }
        else err.textContent = 'Wrong PIN';
      }
    };
    inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 4); err.textContent = ''; if (inp.value.length === 4) check(); };
    $('#pinOk').onclick = check;
    $('#pinCancel').onclick = () => done(false);
  });
}
setInterval(() => { if (S.pinHash && unlockedUntil && Date.now() > unlockedUntil) { unlockedUntil = 0; if ($('#tab-records').classList.contains('active')) renderRecords(); if ($('#tab-sales').classList.contains('active')) showTab('entry'); } }, 15000);

async function selectDay(d) {
  if (needsPin(d) && !(await unlock())) return;
  recDay = d;
  if (/^m:/.test(d)) { const [f, t] = monthRange(d.slice(2)); $('#rFrom').value = f; $('#rTo').value = t; }
  else { $('#rFrom').value = d === 'all' ? '' : d; $('#rTo').value = d === 'all' ? '' : d; }
  renderRecords(true);
}
function setModeUI(mode) {
  recMode = mode;
  $('#mDay').classList.toggle('on', mode === 'day'); $('#mMonth').classList.toggle('on', mode === 'month');
  $('#dToday').textContent = mode === 'day' ? 'Today' : 'This Month';
  $('#dCal').style.display = mode === 'day' ? '' : 'none';
  $('#dPrev').title = mode === 'day' ? 'Previous day' : 'Previous month'; $('#dNext').title = mode === 'day' ? 'Next day' : 'Next month';
}
async function setMode(mode) {
  const target = mode === 'day' ? today() : 'm:' + curMonth();
  if (needsPin(target) && !(await unlock())) return;
  setModeUI(mode); selectDay(target);
}
$('#mDay').onclick = () => { if (recMode !== 'day') setMode('day'); };
$('#mMonth').onclick = () => { if (recMode !== 'month') setMode('month'); };
const baseDay = () => /^\d{4}/.test(recDay) ? recDay : today();
const baseMonth = () => /^m:/.test(recDay) ? recDay.slice(2) : curMonth();
$('#dToday').onclick = () => selectDay(recMode === 'day' ? today() : 'm:' + curMonth());
$('#dPrev').onclick = () => selectDay(recMode === 'day' ? shiftDay(baseDay(), -1) : 'm:' + shiftMonth(baseMonth(), -1));
$('#dNext').onclick = () => {
  if (recMode === 'day') { const n = shiftDay(baseDay(), 1); if (n <= today()) selectDay(n); }
  else { const n = shiftMonth(baseMonth(), 1); if (n <= curMonth()) selectDay('m:' + n); }
};
$('#dCal').onclick = () => { const i = $('#dPick'); i.value = baseDay(); i.max = today(); try { i.showPicker(); } catch (e) { i.focus(); i.click(); } };
$('#dPick').addEventListener('change', () => { if ($('#dPick').value) selectDay($('#dPick').value); });
$('#dStrip').addEventListener('click', ev => { const b = ev.target.closest('[data-day]'); if (b) selectDay(b.dataset.day); });
function renderDayPanel(scroll) {
  const t = today(), cm = curMonth(), locked = isLocked();
  const short = n => n >= 1000 ? '₹' + (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : '₹' + Math.round(n);
  const allChip = `<button data-day="all" class="${recDay === 'all' ? 'on' : ''}"><span class="w">ALL</span><span class="dd">∞</span><span class="amt">${locked ? '🔒' : 'dates'}</span></button>`;
  const first = E.reduce((m, e) => e.date < m ? e.date : m, t);
  if (recMode === 'month') {
    const byMonth = {};
    E.forEach(e => { if (e.type === 'sale') { const k = String(e.date).slice(0, 7); byMonth[k] = (byMonth[k] || 0) + calc(e).total; } });
    const months = []; for (let m = cm; m >= first.slice(0, 7) && months.length < 36; m = shiftMonth(m, -1)) months.push(m);
    while (months.length < 6) months.push(shiftMonth(months[months.length - 1], -1));
    $('#dStrip').innerHTML = allChip + months.map(m => {
      const dt = new Date(m + '-01T00:00:00'), hide = locked;
      return `<button data-day="m:${m}" class="${recDay === 'm:' + m ? 'on' : ''}"><span class="w">${m === cm ? 'THIS MONTH' : dt.getFullYear()}</span><span class="dd">${dt.toLocaleDateString('en-IN', { month: 'short' })}</span><span class="amt">${hide ? '🔒' : byMonth[m] ? short(byMonth[m]) : ''}</span></button>`;
    }).join('');
  } else {
    const byDay = {};
    E.forEach(e => { if (e.type === 'sale') byDay[e.date] = (byDay[e.date] || 0) + calc(e).total; });
    const limit = shiftDay(t, -365), start = first < limit ? limit : first;
    const days = []; for (let d = t; d >= start; d = shiftDay(d, -1)) days.push(d);
    if (days.length < 14) for (let d = shiftDay(days[days.length - 1], -1); days.length < 14; d = shiftDay(d, -1)) days.push(d);
    $('#dStrip').innerHTML = allChip + days.map(d => { const dt = new Date(d + 'T00:00:00');
      return `<button data-day="${d}" class="${recDay === d ? 'on' : ''}"><span class="w">${d === t ? 'TODAY' : dt.toLocaleDateString('en-IN', { weekday: 'short' }).toUpperCase()}</span><span class="dd">${dt.getDate()} ${dt.toLocaleDateString('en-IN', { month: 'short' })}</span><span class="amt">${locked && d !== t ? '🔒' : byDay[d] ? short(byDay[d]) : ''}</span></button>`; }).join('');
  }
  const from = $('#rFrom').value, to = $('#rTo').value;
  const inRange = E.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
  const sales = inRange.filter(e => e.type === 'sale'), sum = f => sales.reduce((s, e) => s + f(calc(e)), 0);
  $('#dSales').textContent = money(sum(c => c.total)); $('#dPaid').textContent = money(sum(c => c.paid)); $('#dDue').textContent = money(sum(c => c.due));
  $('#dCust').textContent = sales.length; $('#dInq').textContent = inRange.filter(e => e.type === 'inquiry').length;
  $('#dTitle').textContent = recDay === 'all' ? 'All Dates' : recDay === 'range' ? `${fmtDate(from) || 'Start'} to ${fmtDate(to) || 'Today'}`
    : /^m:/.test(recDay) ? (recDay.slice(2) === cm ? 'This Month · ' : '') + monthName(recDay.slice(2))
    : (recDay === t ? 'Today · ' : '') + new Date(recDay + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
  $('#dNext').disabled = recMode === 'day' ? (!/^\d{4}/.test(recDay) || recDay >= t) : (!/^m:/.test(recDay) || recDay.slice(2) >= cm);
  if (scroll) { const on = $('#dStrip .on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }
}
matchMedia(NARROW_Q).addEventListener('change', () => { if ($('#tab-records').classList.contains('active')) renderRecords(); });
function filteredRecords() {
  const q = $('#rSearch').value.trim().toLowerCase(), type = $('#rType').value, from = q ? '' : $('#rFrom').value, to = q ? '' : $('#rTo').value;
  return E.filter(e => {
    if (type === 'pending') { if (e.type !== 'sale' || calc(e).due <= 0) return false; }
    else if (type === 'qr') { if (e.source !== 'qr') return false; }
    else if (type && e.type !== type) return false;
    if (from && e.date < from) return false;
    if (to && e.date > to) return false;
    if (q && !(e.name.toLowerCase().includes(q) || e.mobile.includes(q) || (e.bill_no || '').toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)));
}
function actionsHtml(e) {
  const sale = e.type === 'sale';
  return `<button class="wa" title="WhatsApp" data-act="wa" data-id="${e.id}">${WA_ICON}</button>
    ${sale ? `<button class="btn sec sm" data-act="pdf" data-id="${e.id}">PDF</button>` : ''}
    ${!sale && !e.converted_to ? `<button class="btn sm" data-act="conv" data-id="${e.id}">→ Sale</button>` : ''}
    <button class="btn sec sm" data-act="edit" data-id="${e.id}">Edit</button>
    <button class="btn red sm" data-act="del" data-id="${e.id}">✕</button>`;
}
const statusHtml = (e, c) => `<span class="badge ${badgeCls(c.status)}">${c.status === 'Converted' ? '→ ' + esc(e.converted_to) : c.status}</span>`;
function renderRecords(scroll) {
  renderDues();
  if (recDay === null) { recDay = today(); $('#rFrom').value = $('#rTo').value = recDay; scroll = true; }
  if (isLocked() && (needsPin(recDay) || $('#rSearch').value.trim())) { setModeUI('day'); recDay = today(); $('#rFrom').value = $('#rTo').value = recDay; $('#rSearch').value = ''; }
  renderDayPanel(scroll === true);
  lastRange = [$('#rFrom').value, $('#rTo').value];
  const all = filteredRecords(), LIMIT = 150, list = all.slice(0, LIMIT);
  const box = $('#recBox');
  if (!list.length) { box.innerHTML = `<div class="empty">${$('#rSearch').value.trim() ? 'No match found' : 'No entries on this day'}</div>`; return; }
  const more = all.length > LIMIT ? `<div class="more">Showing ${LIMIT} of ${all.length}. Use search or dates to find older entries.</div>` : '';
  if (narrow()) {
    box.innerHTML = '<div class="rlist">' + list.map(e => {
      const c = calc(e), sale = e.type === 'sale';
      return `<div class="rcard">${thumbHtml(e)}
        <div><div class="nm">${esc(e.name)} <span class="badge ${sale ? 'b-sale' : 'b-inq'}">${sale ? 'Sale' : 'Inquiry'}</span>${e.source === 'qr' ? '<span class="badge b-qr">QR</span>' : ''}</div>
          <div class="sub">${esc(e.mobile)} · ${fmtDate(e.date)}${e.bill_no ? ' · ' + esc(e.bill_no) : ''}</div>
          <div class="sub" style="color:var(--text)">${esc(e.work)}${e.description ? ' – ' + esc(e.description) : ''}</div>
          <div class="sub">${[e.artist, e.reference].filter(Boolean).map(esc).join(' · ')}</div></div>
        <div class="amt">${sale ? money(c.total) : ''}${sale || e.converted_to ? `<div style="margin-top:4px">${statusHtml(e, c)}</div>` : ''}${sale && c.due > 0 ? `<div class="sub">Due ${money(c.due)}</div>` : ''}</div>
        <div class="acts">${actionsHtml(e)}</div></div>`;
    }).join('') + '</div>' + more;
  } else {
    box.innerHTML = `<div class="tablewrap"><table><thead><tr><th></th><th>Bill No</th><th>Date</th><th>Type</th><th>Name</th><th>Mobile</th><th>Work</th><th class="hm">Artist</th><th class="hm">Ref</th><th class="num">Total</th><th class="num hm">Due</th><th>Status</th><th></th></tr></thead><tbody>` +
      list.map(e => {
        const c = calc(e), sale = e.type === 'sale';
        return `<tr><td style="width:56px">${thumbHtml(e)}</td>
          <td class="nw">${esc(e.bill_no || '-')}</td><td class="nw">${fmtDate(e.date)}</td>
          <td class="nw"><span class="badge ${sale ? 'b-sale' : 'b-inq'}">${sale ? 'Sale' : 'Inquiry'}</span>${e.source === 'qr' ? '<span class="badge b-qr">QR</span>' : ''}</td>
          <td>${esc(e.name)}</td><td>${esc(e.mobile)}</td>
          <td>${esc(e.work)}${e.description ? '<br><small class="muted">' + esc(e.description) + '</small>' : ''}</td>
          <td class="hm">${esc(e.artist || '-')}</td><td class="hm">${esc(e.reference || '-')}</td>
          <td class="num">${sale ? money(c.total) : '-'}</td><td class="num hm">${sale ? money(c.due) : '-'}</td>
          <td>${statusHtml(e, c)}</td><td><div class="acts">${actionsHtml(e)}</div></td></tr>`;
      }).join('') + '</tbody></table></div>' + more;
  }
  fillThumbs(box);
}
async function handleAction(ev) {
  const b = ev.target.closest('[data-act]'); if (!b) return;
  const e = E.find(x => x.id === b.dataset.id); if (!e) return;
  const a = b.dataset.act;
  if (a === 'photo') openPhoto(e.photo);
  if (a === 'wa') sendWA(e);
  if (a === 'pdf') makePDF(e);
  if (a === 'conv') loadIntoForm(e, true);
  if (a === 'edit') loadIntoForm(e, false);
  if (a === 'done') updateEntry(e, { reminder_done: true });
  if (a === 'del' && confirm(`Delete entry for ${e.name}? This cannot be undone.`)) {
    busy('Deleting...');
    try {
      await api.deleteEntry(e.id);
      if (e.photo) await api.deletePhotos([e.photo, thumbOf(e.photo)]).catch(() => {});
      E = E.filter(x => x.id !== e.id); cacheSave(); renderAll(); renderRecords(); toast('Deleted');
    } catch (err) { toast(errMsg(err), true); } finally { unbusy(); }
  }
}
$('#recBox').addEventListener('click', handleAction);
$('#remRows').addEventListener('click', handleAction);
$('#qrRows').addEventListener('click', handleAction);

/* ---------- PDF Bill ---------- */
function makePDF(e) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: [80, 150] });
  const s = S.studio, c = calc(e), W = 80;
  let y = 12;
  const center = (t, size, bold) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.text(t, W / 2, y, { align: 'center' }); };
  const line = () => { doc.setDrawColor(150); doc.setLineDashPattern([1, 1], 0); doc.line(6, y, W - 6, y); y += 5; };
  const lr = (l, r, bold) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 11 : 9); doc.text(l, 6, y); if (r) doc.text(r, W - 6, y, { align: 'right' }); y += bold ? 6 : 5; };
  center(s.name, 15, true); y += 5;
  if (s.address) { doc.setFontSize(8); doc.setFont('helvetica', 'normal'); const a = doc.splitTextToSize(s.address, W - 12); doc.text(a, W / 2, y, { align: 'center' }); y += a.length * 3.5; }
  if (s.phone) { center('Ph: ' + s.phone, 8); y += 4; }
  y += 1; line();
  lr('Bill No: ' + e.bill_no, fmtDate(e.date));
  lr('Name: ' + e.name);
  lr('Mobile: ' + e.mobile);
  line();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(e.work, 6, y); doc.text(rs(e.amount), W - 6, y, { align: 'right' }); y += 5;
  if (e.description) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); const d = doc.splitTextToSize(e.description, W - 12); doc.text(d, 6, y); y += d.length * 3.5 + 1; }
  if (e.artist) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text('Artist: ' + e.artist, 6, y); y += 5; }
  line();
  if (Number(e.discount)) lr('Discount', '- ' + rs(e.discount));
  lr('TOTAL', rs(c.total), true);
  lr('Paid (' + e.pay_mode + ')', rs(c.paid));
  if (c.due > 0) lr('Balance Due', rs(c.due), true);
  line(); y += 2;
  center('Thank you for visiting!', 9, true); y += 4;
  center('Please follow aftercare instructions.', 7.5);
  shareFile(doc.output('blob'), `${e.bill_no} ${e.name}.pdf`);
}

/* ---------- Excel ---------- */
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const xlsxBlob = wb => new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: XLSX_MIME });
const entryRow = e => { const c = calc(e), sale = e.type === 'sale'; return {
  'Bill No': e.bill_no || '-', 'Date': fmtDate(e.date), 'Type': sale ? 'Sale' : 'Inquiry', 'Name': e.name, 'Mobile': e.mobile,
  'Work': e.work, 'Description': e.description || '', 'Artist': e.artist || '', 'Reference': e.reference || '',
  'Amount': sale ? Number(e.amount) || 0 : '', 'Discount': sale ? Number(e.discount) || 0 : '',
  'Total': sale ? c.total : '', 'Paid': sale ? c.paid : '', 'Due': sale ? c.due : '',
  'Payment Mode': e.pay_mode || '', 'Status': c.status, 'Price Told': e.quote ?? '', 'Remind On': fmtDate(e.follow),
  'Photo': e.photo ? 'Yes' : e.photo_archived ? 'In backup' : '', 'Source': e.source === 'qr' ? 'QR form' : '' }; };
const ENTRY_W = [10, 12, 9, 20, 13, 11, 30, 14, 16, 10, 10, 10, 10, 10, 13, 11, 11, 12, 10, 10];
function summaryRows(list) {
  const sales = list.filter(e => e.type === 'sale'), inqs = list.filter(e => e.type === 'inquiry');
  const sum = f => sales.reduce((s, e) => s + f(e), 0);
  const byMode = m => sales.filter(e => e.pay_mode === m).reduce((s, e) => s + calc(e).paid, 0);
  const rows = [
    ['SUMMARY', ''], ['Total Sales', sum(e => calc(e).total)], ['Collected', sum(e => calc(e).paid)], ['Pending', sum(e => calc(e).due)],
    ['Cash', byMode('Cash')], ['UPI', byMode('UPI')], ['Card', byMode('Card')], ['Discount Given', sum(e => Number(e.discount) || 0)],
    ['Customers', sales.length], ['Inquiries', inqs.length], [], ['WORK', 'Count', 'Amount']
  ];
  const group = key => {
    const g = {};
    sales.forEach(e => { const k = e[key] || '(Not set)'; g[k] = g[k] || [0, 0]; g[k][0]++; g[k][1] += calc(e).total; });
    Object.entries(g).sort((a, b) => b[1][1] - a[1][1]).forEach(([k, v]) => rows.push([k, v[0], v[1]]));
  };
  group('work');
  rows.push([], ['ARTIST', 'Jobs', 'Amount']); group('artist');
  rows.push([], ['REFERENCE', 'Customers', 'Inquiries']);
  const r = {};
  list.forEach(e => { const k = e.reference || '(Not set)'; r[k] = r[k] || [0, 0]; r[k][e.type === 'sale' ? 0 : 1]++; });
  Object.entries(r).sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1])).forEach(([k, v]) => rows.push([k, v[0], v[1]]));
  return rows;
}
function addSheet(wb, name, ws, widths) { ws['!cols'] = widths.map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, name); }
function renderExcelTab() {
  $('#dayDate').value = $('#dayDate').value || today();
  $('#monthDate').value = $('#monthDate').value || today().slice(0, 7);
  $('#lastBackup').textContent = S.lastBackup ? 'Last backup: ' + new Date(S.lastBackup).toLocaleString('en-IN') : 'No backup yet';
  const withPhoto = E.filter(e => e.photo).length;
  $('#photoCount').textContent = `Photos in app: ${withPhoto} (about ${Math.round(withPhoto * 0.22)} MB of 1000 MB free space)`;
}
$('#dayBtn').onclick = async () => {
  const d = $('#dayDate').value || today();
  if (d !== today() && !(await unlock())) return;
  const list = sortList(E.filter(e => e.date === d));
  if (!list.length) { toast('No entries on this day', true); return; }
  const wb = XLSX.utils.book_new();
  addSheet(wb, 'Entries', XLSX.utils.json_to_sheet(list.map(entryRow)), ENTRY_W);
  const sum = summaryRows(list); sum.unshift([S.studio.name + ' - ' + fmtDate(d)], []);
  addSheet(wb, 'Day Summary', XLSX.utils.aoa_to_sheet(sum), [22, 12, 12]);
  shareFile(xlsxBlob(wb), `${S.studio.name} ${fmtDate(d)}.xlsx`);
};
$('#monthBtn').onclick = async () => {
  const m = $('#monthDate').value || today().slice(0, 7);
  if (!(await unlock())) return;
  const list = sortList(E.filter(e => String(e.date).startsWith(m)));
  if (!list.length) { toast('No entries in this month', true); return; }
  const wb = XLSX.utils.book_new();
  addSheet(wb, 'All Entries', XLSX.utils.json_to_sheet(list.map(entryRow)), ENTRY_W);
  const days = {};
  list.forEach(e => { const k = e.date; days[k] = days[k] || { c: 0, i: 0, t: 0, p: 0, d: 0 };
    if (e.type === 'inquiry') days[k].i++; else { const c = calc(e); days[k].c++; days[k].t += c.total; days[k].p += c.paid; days[k].d += c.due; } });
  const dRows = [['Date', 'Customers', 'Inquiries', 'Total Sales', 'Collected', 'Pending']];
  Object.keys(days).sort().forEach(k => dRows.push([fmtDate(k), days[k].c, days[k].i, days[k].t, days[k].p, days[k].d]));
  const tot = i => dRows.slice(1).reduce((s, r) => s + r[i], 0);
  dRows.push([], ['TOTAL', tot(1), tot(2), tot(3), tot(4), tot(5)]);
  addSheet(wb, 'Daily Totals', XLSX.utils.aoa_to_sheet(dRows), [12, 11, 10, 12, 12, 12]);
  const [yy, mm] = m.split('-');
  const sum = summaryRows(list); sum.unshift([S.studio.name + ' - ' + mm + '-' + yy], []);
  addSheet(wb, 'Month Summary', XLSX.utils.aoa_to_sheet(sum), [22, 12, 12]);
  shareFile(xlsxBlob(wb), `${S.studio.name} ${mm}-${yy}.xlsx`);
};

/* ---------- Sales (artist-wise) ---------- */
async function setSalesRange(r) {
  const t = today(), [y, m] = t.split('-').map(Number), pad = n => String(n).padStart(2, '0');
  let f = '', to = '';
  if (r === 'today') f = to = t;
  if (r === 'yesterday') { const d = new Date(t + 'T00:00:00'); d.setDate(d.getDate() - 1); f = to = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  if (r === 'month') { f = `${y}-${pad(m)}-01`; to = t; }
  if (r === 'lastmonth') { const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1; f = `${ly}-${pad(lm)}-01`; to = `${ly}-${pad(lm)}-${pad(new Date(ly, lm, 0).getDate())}`; }
  if (olderThanMonth(f) && !(await unlock())) return;
  $('#aFrom').value = f; $('#aTo').value = to;
  renderSales();
}
$$('[data-r]').forEach(b => b.onclick = () => setSalesRange(b.dataset.r));
let lastSales = ['', ''];
$('#aArtist').addEventListener('input', renderSales);
['#aFrom', '#aTo'].forEach(id => $(id).addEventListener('change', async () => {
  if (olderThanMonth($('#aFrom').value) && !(await unlock())) { $('#aFrom').value = lastSales[0]; $('#aTo').value = lastSales[1]; return; }
  renderSales();
}));
let salesInit = false;
function renderSales() {
  if (isLocked()) { showTab('entry'); return; }
  if (!salesInit) { salesInit = true; setSalesRange('month'); return; }
  if (olderThanMonth($('#aFrom').value) && isLocked()) { $('#aFrom').value = curMonth() + '-01'; $('#aTo').value = today(); }
  lastSales = [$('#aFrom').value, $('#aTo').value];
  const sel = $('#aArtist'), cur = sel.value;
  const names = [...new Set([...S.artists, ...E.filter(e => e.type === 'sale' && e.artist).map(e => e.artist)])];
  sel.innerHTML = '<option value="">All Artists</option>' + names.map(a => `<option>${esc(a)}</option>`).join('');
  sel.value = names.includes(cur) ? cur : '';
  const artist = sel.value, from = $('#aFrom').value, to = $('#aTo').value;
  const list = E.filter(e => e.type === 'sale' && (!artist || e.artist === artist) && (!from || e.date >= from) && (!to || e.date <= to));
  const sum = (l, f) => l.reduce((s, e) => s + f(calc(e)), 0);
  $('#aTotal').textContent = money(sum(list, c => c.total));
  $('#aPaid').textContent = money(sum(list, c => c.paid));
  $('#aJobs').textContent = list.length;
  $('#aDue').textContent = money(sum(list, c => c.due));

  $('#aArtistCard').style.display = artist ? 'none' : 'block';
  if (!artist) {
    const g = {};
    list.forEach(e => { const k = e.artist || '(Not set)'; g[k] = g[k] || []; g[k].push(e); });
    const rows = Object.entries(g).sort((a, b) => sum(b[1], c => c.total) - sum(a[1], c => c.total));
    $('#aArtistRows').innerHTML = rows.length ? rows.map(([k, l]) => `<tr data-artist="${esc(k)}" style="cursor:pointer">
      <td><b>${esc(k)}</b></td><td class="num">${l.length}</td><td class="num">${money(sum(l, c => c.total))}</td><td class="num">${money(sum(l, c => c.paid))}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">No sales in this period</td></tr>';
  }

  const label = from && to && from === to ? fmtDate(from) : from || to ? `${fmtDate(from) || 'Start'} to ${fmtDate(to) || 'Today'}` : 'All Time';
  $('#aDaysTitle').textContent = `Day by Day · ${artist || 'All Artists'} · ${label}`;
  const days = {};
  list.forEach(e => { (days[e.date] = days[e.date] || []).push(e); });
  const keys = Object.keys(days).sort().reverse();
  $('#aDays').innerHTML = keys.length ? keys.map(k => {
    const l = days[k].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const wd = new Date(k + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
    return `<details class="day"><summary><span class="d">${fmtDate(k)} <span class="j">${wd}</span></span>
      <span class="j">${l.length} job${l.length > 1 ? 's' : ''}</span><span class="t">${money(sum(l, c => c.total))}</span></summary>
      <div class="items">${l.map(e => { const c = calc(e); return `<div class="it"><span><b>${esc(e.bill_no || '')}</b> ${esc(e.name)} · ${esc(e.work)}${e.description ? ' – ' + esc(e.description) : ''}${artist ? '' : ` · <span class="muted">${esc(e.artist || '-')}</span>`}</span>
        <span class="nw">${money(c.total)}${c.due > 0 ? ` <span class="badge b-pending">Due ${money(c.due)}</span>` : ''}</span></div>`; }).join('')}
      <div class="it" style="font-weight:700"><span>Collected ${money(sum(l, c => c.paid))}</span><span>Total ${money(sum(l, c => c.total))}</span></div></div></details>`;
  }).join('') : '<div class="empty">No sales in this period</div>';
}
$('#aArtistRows').addEventListener('click', ev => { const tr = ev.target.closest('[data-artist]'); if (!tr || tr.dataset.artist === '(Not set)') return; $('#aArtist').value = tr.dataset.artist; renderSales(); scrollTo(0, 0); });

$('#contactsBtn').onclick = () => {
  const m = {};
  E.forEach(e => { if (!e.mobile) return; const p = m[e.mobile]; if (!p || String(e.created_at) > String(p.created_at)) m[e.mobile] = e; });
  const rows = Object.values(m).map(e => ({ Name: e.name, Mobile: e.mobile })).sort((a, b) => a.Name.localeCompare(b.Name));
  if (!rows.length) { toast('No customers yet', true); return; }
  const wb = XLSX.utils.book_new();
  addSheet(wb, 'Contacts', XLSX.utils.json_to_sheet(rows), [26, 14]);
  shareFile(xlsxBlob(wb), `${S.studio.name} Contacts ${fmtDate(today())}.xlsx`);
};

/* ---------- Backup ---------- */
const safeName = s => String(s).replace(/[^\w\- ]+/g, '').replace(/\s+/g, ' ').trim();
function backupText(list, from, to) {
  const pad = (v, n) => { v = String(v ?? ''); return v.length > n ? v.slice(0, n - 1) + '…' : v.padEnd(n); };
  const amt = n => Math.round(Number(n) || 0).toLocaleString('en-IN');
  const sales = list.filter(e => e.type === 'sale'), line = '='.repeat(96), thin = '-'.repeat(96);
  const tot = f => sales.reduce((s, e) => s + f(calc(e)), 0);
  const out = [
    `${S.studio.name} - BACKUP REPORT`,
    `Saved on : ${new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}`,
    `Period   : ${from || to ? `${fmtDate(from) || 'Start'} to ${fmtDate(to) || 'Today'}` : 'All dates'}`,
    `Entries  : ${list.length}  (Sales ${sales.length}, Inquiries ${list.length - sales.length})`,
    `Totals   : Sales Rs. ${amt(tot(c => c.total))}  |  Collected Rs. ${amt(tot(c => c.paid))}  |  Pending Rs. ${amt(tot(c => c.due))}`,
    line
  ];
  const byDay = {};
  list.forEach(e => (byDay[e.date] = byDay[e.date] || []).push(e));
  Object.keys(byDay).sort().forEach(d => {
    const day = byDay[d], ds = day.filter(e => e.type === 'sale'), dt = new Date(d + 'T00:00:00');
    out.push('', `${fmtDate(d)}  ${dt.toLocaleDateString('en-IN', { weekday: 'long' })}   ·   Sales Rs. ${amt(ds.reduce((s, e) => s + calc(e).total, 0))}   ·   ${ds.length} sale(s), ${day.length - ds.length} inquiry(s)`, thin);
    out.push(`${pad('BILL', 10)} ${pad('NAME', 20)} ${pad('MOBILE', 11)} ${pad('WORK', 10)} ${pad('ARTIST', 10)} ${pad('TOTAL', 9)} ${pad('PAID', 9)} DUE`);
    day.forEach(e => {
      const c = calc(e), sale = e.type === 'sale';
      out.push(`${pad(sale ? e.bill_no : 'INQUIRY', 10)} ${pad(e.name, 20)} ${pad(e.mobile, 11)} ${pad(e.work, 10)} ${pad(e.artist || '-', 10)} ` +
        (sale ? `${pad(amt(c.total), 9)} ${pad(amt(c.paid), 9)} ${amt(c.due)}` : (e.converted_to ? `Converted to ${e.converted_to}` : e.source === 'qr' ? 'From QR form' : '')));
      const extra = [e.description, e.reference && 'Ref: ' + e.reference, e.photo_file && 'Photo: ' + e.photo_file].filter(Boolean).join('  |  ');
      if (extra) out.push(`${' '.repeat(11)}${extra}`);
    });
  });
  out.push('', line, 'To restore: Excel tab > Restore from Backup > choose this ZIP file.', 'Keep restore-data.json inside the ZIP. The app needs it to restore.');
  return out.join('\r\n');
}
$('#backupBtn').onclick = async () => {
  if (!(await unlock())) return;
  const from = $('#bFrom').value, to = $('#bTo').value, withPhotos = $('#bPhotos').value === '1';
  const list = sortList(E.filter(e => (!from || e.date >= from) && (!to || e.date <= to))).map(clone);
  if (!list.length) { toast('No entries to back up', true); return; }
  busy('Preparing backup...');
  try {
    const zip = new JSZip(), used = new Set();
    if (withPhotos) {
      const ph = list.filter(e => e.photo);
      for (let i = 0; i < ph.length; i++) {
        const e = ph[i];
        busyText(`Downloading photos ${i + 1} / ${ph.length}`);
        let base = safeName(`${e.bill_no || 'INQ ' + fmtDate(e.date)} ${e.name}`) || e.id, name = base, n = 2;
        while (used.has(name)) name = `${base} ${n++}`;
        used.add(name);
        try { zip.file(`photos/${name}.jpg`, await api.downloadPhoto(e.photo)); e.photo_file = `photos/${name}.jpg`; } catch (err) {}
      }
    }
    zip.file('backup.txt', backupText(list, from, to));
    zip.file('restore-data.json', JSON.stringify({ version: 2, settings: S, entries: list }));
    busyText('Creating ZIP...');
    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
    S.lastBackup = Date.now();
    api.saveSettings(S).catch(() => {}); cacheSave(); renderStats(); renderExcelTab();
    unbusy();
    shareFile(blob, `INKPOINT Backup ${fmtDate(today())}${from || to ? ` (${fmtDate(from) || 'start'} to ${fmtDate(to) || 'today'})` : ''}.zip`);
    return;
  } catch (e) { toast(errMsg(e), true); }
  unbusy();
};

function convertOld(d) {
  return {
    settings: { studio: d.studio, artists: d.artists || [], works: d.works || [], references: d.references || [] },
    entries: (d.entries || []).map(o => ({
      id: String(o.id || newId()), created_at: new Date(o.createdAt || Date.now()).toISOString(), bill_no: o.billNo || null,
      type: o.type === 'inquiry' ? 'inquiry' : 'sale', date: o.date || today(), name: o.name || '', mobile: o.mobile || '',
      reference: o.reference || '', work: o.work || '', description: o.desc || '', artist: o.artist || '',
      amount: Number(o.amount) || 0, discount: Number(o.discount) || 0, paid: Number(o.paid) || 0, pay_mode: o.payMode || '',
      quote: o.quote ? Number(o.quote) : null, follow: o.follow || null, reminded_on: o.remindedOn || null,
      reminder_done: !!o.reminderDone, converted_to: o.convertedTo || null, photo: null, photo_archived: false
    }))
  };
}
function parseBackupText(text) {
  const i = text.indexOf(MARK);
  if (i < 0) throw new Error(/BACKUP REPORT/.test(text) ? 'Please choose the backup ZIP file, not backup.txt' : 'This is not a valid backup file');
  const d = JSON.parse(text.slice(i + MARK.length).trim());
  if (d.version === 2) return { settings: d.settings || {}, entries: d.entries || [] };
  if (Array.isArray(d.entries)) return convertOld(d);
  throw new Error('This is not a valid backup file');
}
async function importData(data, zip) {
  const existingBills = new Map(E.filter(e => e.bill_no).map(e => [e.bill_no, e.id]));
  const rows = [];
  for (let i = 0; i < data.entries.length; i++) {
    const e = Object.assign({}, data.entries[i]);
    if (e.bill_no && existingBills.has(e.bill_no) && existingBills.get(e.bill_no) !== e.id) e.bill_no = e.bill_no + '-OLD';
    if (zip && e.photo_file && zip.file(e.photo_file)) {
      busyText(`Uploading photos ${i + 1} / ${data.entries.length}`);
      const blob = await zip.file(e.photo_file).async('blob');
      const path = e.id + '.jpg';
      await api.uploadPhoto(path, new Blob([blob], { type: 'image/jpeg' }));
      await api.uploadPhoto(thumbOf(path), await compress(blob, 240, 0.6));
      delete urlCache[path]; delete urlCache[thumbOf(path)];
      e.photo = path; e.photo_archived = false;
    }
    rows.push(toRow(e));
  }
  busyText('Saving entries...');
  await api.saveEntries(rows);
  await api.syncBillSeq();
  const s = data.settings || {};
  ['artists', 'works', 'references'].forEach(k => (s[k] || []).forEach(v => { if (!S[k].some(x => x.toLowerCase() === String(v).toLowerCase())) S[k].push(v); }));
  if (s.studio && !S.studio.address && !S.studio.phone) S.studio = Object.assign({}, S.studio, s.studio);
  await api.saveSettings(S);
  await refresh(true);
  return rows.length;
}
$('#restoreBtn').onclick = () => $('#restoreFile').click();
$('#restoreFile').onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (!f) return;
  busy('Reading backup...');
  try {
    let zip = null, text;
    if (/\.zip$/i.test(f.name) || f.type.includes('zip')) {
      zip = await JSZip.loadAsync(f);
      const j = zip.file('restore-data.json');
      if (j) text = MARK + (await j.async('string'));
      else { const t = zip.file('backup.txt'); if (!t) throw new Error('This is not a valid backup file'); text = await t.async('string'); }
    } else text = await f.text();
    const data = parseBackupText(text);
    unbusy();
    if (!confirm(`Restore ${data.entries.length} entries from this backup?\n\nExisting entries are kept. Same entries get updated.`)) return;
    busy('Restoring...');
    const n = await importData(data, zip);
    toast(`Restored ${n} entries`);
  } catch (e) { toast(errMsg(e), true); }
  unbusy();
};

async function checkOldData(force) {
  let d;
  try { d = JSON.parse(localStorage.getItem(OLD_KEY)); } catch (e) { return; }
  if (!d || !Array.isArray(d.entries) || !d.entries.length) return;
  $('#oldDataBtn').style.display = '';
  if (!force && localStorage.getItem('inkpoint_old_asked')) return;
  localStorage.setItem('inkpoint_old_asked', '1');
  if (!confirm(`Found ${d.entries.length} entries from the old offline app on this device.\n\nUpload them to the online system now?`)) return;
  busy('Uploading old data...');
  try { const n = await importData(convertOld(d), null); localStorage.setItem('inkpoint_old_imported', '1'); toast(`Uploaded ${n} old entries`); }
  catch (e) { toast(errMsg(e), true); }
  unbusy();
}
$('#oldDataBtn').onclick = () => checkOldData(true);

$('#freeBtn').onclick = async () => {
  const d = $('#freeDate').value;
  if (!d) { toast('Select a date', true); return; }
  const list = E.filter(e => e.photo && e.date < d);
  if (!list.length) { toast('No photos before this date', true); return; }
  if (!confirm(`Delete ${list.length} photos of entries before ${fmtDate(d)} from the app?\n\nMake sure you saved a Backup WITH PHOTOS for these dates first. Entries stay, only photos are removed.`)) return;
  busy('Deleting photos...');
  try {
    await api.deletePhotos(list.flatMap(e => [e.photo, thumbOf(e.photo)]));
    const rows = list.map(e => toRow(Object.assign({}, e, { photo: null, photo_archived: true })));
    await api.saveEntries(rows);
    rows.forEach(putLocal); cacheSave(); renderAll(); renderExcelTab();
    toast(`Deleted ${list.length} photos`);
  } catch (e) { toast(errMsg(e), true); }
  unbusy();
};

/* ---------- Settings ---------- */
let pinResetUntil = 0, codeSentAt = 0;
const maskEmail = e => { const [a, d] = String(e || '').split('@'); return a ? a.slice(0, 2) + '***@' + (d || '') : ''; };
function renderPinBox() {
  const has = !!S.pinHash, verified = Date.now() < pinResetUntil;
  $('#pinStatus').textContent = verified ? 'Email verified. Set the new PIN below.'
    : has ? 'PIN is set. Only today is open. Sales tab, past days, months, ALL, search and Excel exports ask for it. Stays open for 5 minutes after unlocking. Forgot it? Get a code on the owner email.'
    : `No PIN set yet. To set one, a code will be sent to the owner email (${maskEmail(user && user.email)}).`;
  $('#pinFields').style.display = has || verified ? '' : 'none';
  $('#pinOldBox').style.display = has && !verified ? '' : 'none';
  $('#pinSave').style.display = has || verified ? '' : 'none';
  $('#pinSendCode').style.display = verified ? 'none' : '';
  $('#pinSendCode').textContent = has ? 'Forgot PIN? Email code' : 'Send code to owner email';
  $('#pinLockNow').style.display = has && !verified ? '' : 'none';
  if (verified) $('#pinCodeBox').style.display = 'none';
  ['#pinOld', '#pinNew', '#pinNew2'].forEach(id => $(id).value = '');
}
['#pinOld', '#pinNew', '#pinNew2'].forEach(id => $(id).addEventListener('input', () => { $(id).value = $(id).value.replace(/\D/g, '').slice(0, 4); }));
$('#pinCode').addEventListener('input', () => { $('#pinCode').value = $('#pinCode').value.replace(/\D/g, '').slice(0, 8); });
$('#pinSendCode').onclick = async () => {
  const email = user && user.email;
  if (!email) { toast('Please login again', true); return; }
  if (Date.now() - codeSentAt < 60000) { toast(`Wait ${Math.ceil((60000 - (Date.now() - codeSentAt)) / 1000)} seconds before asking again`, true); return; }
  busy('Sending code...');
  try {
    await api.sendEmailCode(email);
    codeSentAt = Date.now();
    $('#pinCodeSent').textContent = `A code was sent to ${maskEmail(email)}. Check inbox and spam, then enter it here.`;
    $('#pinCodeBox').style.display = ''; $('#pinCode').value = ''; setTimeout(() => $('#pinCode').focus(), 50);
  } catch (e) { toast(/rate|limit|seconds/i.test(e.message || '') ? 'Too many emails. Try again after some time.' : errMsg(e), true); }
  finally { unbusy(); }
};
$('#pinVerify').onclick = async () => {
  const code = $('#pinCode').value;
  if (code.length < 6) { toast('Enter the code from the email', true); return; }
  busy('Checking code...');
  try { await api.verifyEmailCode(user.email, code); pinResetUntil = Date.now() + 10 * 60000; renderPinBox(); toast('Verified. Set the new PIN.'); }
  catch (e) { toast(/expired|invalid|token/i.test(e.message || '') ? 'Wrong or expired code' : errMsg(e), true); }
  finally { unbusy(); }
};
$('#pinSave').onclick = async () => {
  const o = $('#pinOld').value, a = $('#pinNew').value, b = $('#pinNew2').value, verified = Date.now() < pinResetUntil;
  if (!S.pinHash && !verified) { toast('Verify the email code first', true); return; }
  if (S.pinHash && !verified && await hashPin(o, S.pinSalt) !== S.pinHash) { toast('Current PIN is wrong', true); return; }
  if (!/^\d{4}$/.test(a)) { toast('New PIN must be exactly 4 digits', true); return; }
  if (a !== b) { toast('New PINs do not match', true); return; }
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
  const prev = [S.pinHash, S.pinSalt];
  S.pinSalt = salt; S.pinHash = await hashPin(a, salt); unlockedUntil = 0;
  if (await saveSettingsNow('PIN saved')) pinResetUntil = 0; else [S.pinHash, S.pinSalt] = prev;
  renderPinBox();
};
$('#pinLockNow').onclick = () => { unlockedUntil = 0; toast('Locked'); };
$('#duesDaySave').onclick = async () => { S.duesDay = Number($('#duesDay').value); await saveSettingsNow('Reminder day saved'); renderDues(); };

function renderSettings() {
  renderPinBox(); $('#duesDay').value = String(S.duesDay ?? 1);
  $('#sName').value = S.studio.name; $('#sAddr').value = S.studio.address; $('#sPhone').value = S.studio.phone;
  ['artists', 'works', 'references'].forEach(k => {
    $('#list-' + k).innerHTML = S[k].length ? S[k].map((x, i) => `<span class="chip">${esc(x)}<button data-rm="${k}" data-i="${i}">✕</button></span>`).join('') : '<span class="muted">None yet</span>';
  });
}
async function saveSettingsNow(msg) {
  busy('Saving...');
  try { await api.saveSettings(S); cacheSave(); renderSettings(); refreshSelects(); if (msg) toast(msg); return true; }
  catch (e) { toast(errMsg(e), true); return false; } finally { unbusy(); }
}
$('#saveStudio').onclick = () => {
  S.studio = { name: $('#sName').value.trim() || 'INKPOINT TATTOO', address: $('#sAddr').value.trim(), phone: $('#sPhone').value.trim() };
  saveSettingsNow('Saved');
};
$$('[data-add]').forEach(b => {
  const k = b.dataset.add, inp = $('#new-' + k);
  b.onclick = () => {
    const v = inp.value.trim(); if (!v) return;
    if (S[k].some(x => x.toLowerCase() === v.toLowerCase())) { toast('Already added', true); return; }
    S[k].push(v); inp.value = ''; saveSettingsNow();
  };
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') b.click(); });
});
$('#tab-settings').addEventListener('click', ev => {
  const b = ev.target; if (!b.dataset.rm) return;
  if (!confirm(`Remove "${S[b.dataset.rm][b.dataset.i]}"?`)) return;
  S[b.dataset.rm].splice(b.dataset.i, 1); saveSettingsNow();
});
$('#logoutBtn').onclick = async () => {
  if (!confirm('Logout from this device?')) return;
  try { await api.signOut(); } catch (e) {}
  localStorage.removeItem(CACHE_KEY);
  location.reload();
};

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading || saving || busyCount || $('#fMobile').value || $('#fName').value) return;
    reloading = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
}
boot();
