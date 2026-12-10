'use strict';
const $ = id => document.getElementById(id);
let db, records = [], editing = null, shown = 100, saving = false;

/* ---------- yaddaş (IndexedDB) ---------- */
function openDb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open('stomatoloq', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('records', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
// Yazı yalnız tranzaksiya tam bitəndə uğurlu sayılır.
function write(action) {
  return new Promise((ok, fail) => {
    const t = db.transaction('records', 'readwrite');
    action(t.objectStore('records'));
    t.oncomplete = ok;
    t.onerror = t.onabort = () => fail(t.error);
  });
}
function readAll() {
  return new Promise((ok, fail) => {
    const r = db.transaction('records').objectStore('records').getAll();
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
const pref = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* vacib deyil */ } }
};

/* ---------- köməkçilər ---------- */
// "Şəhla Əliyeva" axtarışda "sehla eliyeva" kimi də tapılır.
const norm = s => s.toLocaleLowerCase('az')
  .replace(/ə/g, 'e').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ü/g, 'u')
  .replace(/ğ/g, 'g').replace(/ş/g, 's').replace(/ç/g, 'c')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\s+/g, ' ').trim();

// Pul qəpiklə (tam ədəd) saxlanılır ki, hesabda səhv olmasın.
function toQepik(text) {
  const t = text.replace(/[\s₼]/g, '').replace(',', '.');
  if (t === '') return 0;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(parseFloat(t) * 100);
}
const money = q => (q / 100).toFixed(q % 100 ? 2 : 0) + ' ₼';
const plain = q => q ? String(q / 100) : '';
function today() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const showDate = d => d.split('-').reverse().join('.');
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 3000);
}

/* ---------- siyahı ---------- */
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
// Cədvəlin bir sətri: ad, görülən iş, məbləğ, verilən pul, tarix.
const num = q => (q / 100).toFixed(q % 100 ? 2 : 0);
function tableHead() {
  const row = el('div', 'tr th');
  for (const [text, cls] of [['Xəstə', ''], ['Görülən iş', ''], ['Məbləğ', 'num'], ['Verilib', 'num'], ['Tarix', 'date']]) {
    row.append(el('span', cls, text));
  }
  return row;
}
function item(r) {
  const debt = r.price - r.paid;
  const row = el('button', debt > 0 ? 'tr owe' : 'tr');
  const paid = el('span', 'num paid', num(r.paid));
  if (debt > 0) paid.append(el('small', '', 'borc ' + num(debt)));
  const [y, m, d] = r.date.split('-');
  row.append(el('span', 'name', r.name), el('span', 'work', r.work), el('span', 'num', num(r.price)),
    paid, el('span', 'date', `${d}.${m}.${y.slice(2)}`));
  row.onclick = () => openForm(r);
  return row;
}
function found() {
  const words = norm($('q').value).split(' ').filter(Boolean);
  return records.filter(r => { const n = norm(r.name); return words.every(w => n.includes(w)); })
    .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
}
function render() {
  const rows = found(), searching = $('q').value.trim() !== '';
  $('countLabel').textContent = searching ? 'Tapıldı' : 'Qeydlər';
  $('count').textContent = rows.length;
  $('paidSum').textContent = money(rows.reduce((s, r) => s + r.paid, 0));
  $('debtSum').textContent = money(rows.reduce((s, r) => s + Math.max(0, r.price - r.paid), 0));
  const list = $('list');
  list.textContent = '';
  if (!rows.length) {
    list.append(el('div', 'empty', searching ? 'Belə xəstə tapılmadı.' : 'Hələ qeyd yoxdur. Aşağıdakı «Yeni qeyd» düyməsinə basın.'));
  }
  let month = '', table;
  for (const r of rows.slice(0, shown)) {
    const key = r.date.slice(0, 7);
    if (key !== month) {
      month = key;
      const head = el('div', 'month');
      const inMonth = rows.filter(x => x.date.startsWith(key)).length;
      head.append(el('span', '', `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`), el('span', '', `${inMonth} qeyd`));
      table = el('div', 'table');
      table.append(tableHead());
      list.append(head, table);
    }
    table.append(item(r));
  }
  if (rows.length > shown) {
    const more = el('button', 'more', 'Daha çox göstər');
    more.onclick = () => { shown += 200; render(); };
    list.append(more);
  }
  renderWarn();
}

/* ---------- forma ---------- */
function openScreen(id) {
  $(id).hidden = false;
  $(id).scrollTop = 0;
  history.pushState({ screen: id }, '');
}
function hideScreens() { $('form').hidden = $('backup').hidden = $('design').hidden = true; }
const closeScreen = () => history.back();
addEventListener('popstate', hideScreens);

function openForm(r) {
  editing = r || null;
  $('formTitle').textContent = r ? 'Qeydi dəyiş' : 'Yeni qeyd';
  $('name').value = r ? r.name : '';
  $('work').value = r ? r.work : '';
  $('price').value = r ? plain(r.price) : '';
  $('paid').value = r ? plain(r.paid) : '';
  $('date').value = r ? r.date : today();
  $('del').hidden = !r;
  $('names').textContent = '';
  debtLine();
  openScreen('form');
}
function debtLine() {
  const a = toQepik($('price').value), b = toQepik($('paid').value), line = $('debtLine');
  line.className = '';
  if (a === null || b === null) { line.textContent = 'Pulu yalnız rəqəmlə yazın'; line.className = 'red'; }
  else if (a > b) { line.textContent = 'Qalıq borc: ' + money(a - b); line.className = 'red'; }
  else line.textContent = '';
}
// Əvvəl yazılmış xəstənin adını təklif edir.
function suggest() {
  const box = $('names'), t = norm($('name').value);
  box.textContent = '';
  if (t.length < 2) return;
  const names = [...new Set(records.map(r => r.name))].filter(n => norm(n).includes(t) && norm(n) !== t);
  for (const n of names.slice(0, 5)) {
    const b = el('button', '', n);
    b.type = 'button';
    b.onclick = () => { $('name').value = n; box.textContent = ''; };
    box.append(b);
  }
}
async function save(event) {
  event.preventDefault();
  if (saving) return;
  const name = $('name').value.replace(/\s+/g, ' ').trim();
  const price = toQepik($('price').value), paid = toQepik($('paid').value);
  if (!name) { toast('Xəstənin adını yazın'); $('name').focus(); return; }
  if (price === null || paid === null) { toast('Pulu yalnız rəqəmlə yazın'); return; }
  const r = {
    id: editing ? editing.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    created: editing ? editing.created : Date.now(),
    updated: Date.now(),
    name, work: $('work').value.trim(), price, paid,
    date: $('date').value || today()
  };
  saving = true;
  try {
    await write(s => s.put(r));
    records = await readAll();
    closeScreen();
    render();
    toast('✓ Yadda saxlanıldı');
  } catch {
    alert('Yadda saxlanılmadı! Telefonda boş yer olduğunu yoxlayın və yenidən basın.');
  } finally { saving = false; }
}
async function remove() {
  if (!editing || !confirm(`${editing.name}: bu qeyd silinsin? Geri qaytarmaq olmayacaq.`)) return;
  try {
    const id = editing.id;
    await write(s => s.delete(id));
    records = await readAll();
    closeScreen();
    render();
    toast('Qeyd silindi');
  } catch { alert('Silinmədi, yenidən cəhd edin.'); }
}

/* ---------- ehtiyat nüsxə ---------- */
function backupFile() {
  const text = JSON.stringify({ app: 'stomatoloq', version: 1, saved: new Date().toISOString(), records });
  return new File([text], `defter-${today()}.json`, { type: 'application/json' });
}
function backupDone() { pref.set('lastBackup', String(Date.now())); renderWarn(); showLast(); }
function download() {
  const f = backupFile(), a = el('a');
  a.href = URL.createObjectURL(f);
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  backupDone();
  toast('Nüsxə «Yükləmələr» qovluğundadır');
}
async function share() {
  // Bəzi telefonlar .json faylı göndərmir, ona görə mətn faylı kimi göndərilir.
  const f = new File([backupFile()], `defter-${today()}.txt`, { type: 'text/plain' });
  if (!navigator.canShare || !navigator.canShare({ files: [f] })) return download();
  try { await navigator.share({ files: [f] }); backupDone(); }
  catch (e) { if (e.name !== 'AbortError') download(); }
}
const valid = r => r && typeof r.id === 'string' && typeof r.name === 'string' && typeof r.work === 'string'
  && Number.isInteger(r.price) && Number.isInteger(r.paid) && /^\d{4}-\d{2}-\d{2}$/.test(r.date);

// Qaytarma heç nəyi silmir: yalnız çatışmayanları və daha yeni olanları əlavə edir.
async function restore(file) {
  let incoming;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'stomatoloq' || !Array.isArray(data.records)) throw new Error();
    incoming = data.records.filter(valid);
  } catch { alert('Bu fayl dəftərin nüsxəsi deyil.'); return; }
  const have = new Map(records.map(r => [r.id, r]));
  const fresh = incoming.filter(r => !have.has(r.id) || (r.updated || 0) > (have.get(r.id).updated || 0));
  try {
    await write(s => fresh.forEach(r => s.put(r)));
    records = await readAll();
    render();
    alert(`Hazırdır. Qaytarılan qeyd sayı: ${fresh.length}`);
  } catch { alert('Qaytarmaq alınmadı, yenidən cəhd edin.'); }
}
function showLast() {
  const t = Number(pref.get('lastBackup'));
  $('lastBackup').textContent = t ? 'Son nüsxə: ' + new Date(t).toLocaleDateString('az') : 'Hələ nüsxə saxlanılmayıb.';
}
function renderWarn() {
  const last = Number(pref.get('lastBackup')) || Math.min(Date.now(), ...records.map(r => r.created));
  const days = Math.floor((Date.now() - last) / 86400000);
  $('warn').hidden = !(records.length && days >= 7);
  $('warnText').textContent = `${days} gündür ehtiyat nüsxə saxlanılmayıb.`;
}

/* ---------- dizayn ---------- */
const THEMES = { zumrud: '#0d9488', gece: '#12162a', kagiz: '#6b3f22', gul: '#a21caf' };
function setTheme(name) {
  if (!THEMES[name]) name = 'zumrud';
  document.documentElement.dataset.theme = name;
  document.querySelector('meta[name=theme-color]').content = THEMES[name];
  for (const b of $('themes').children) b.classList.toggle('on', b.dataset.t === name);
}

/* ---------- başlanğıc ---------- */
async function start() {
  setTheme(pref.get('theme'));
  try {
    db = await openDb();
    records = await readAll();
  } catch {
    $('list').textContent = 'Yaddaş açılmadı. Proqramı bağlayıb yenidən açın. Gizli (inkognito) rejimdə işləmir.';
    $('add').hidden = true;
    return;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  $('q').oninput = () => { shown = 100; render(); };
  $('add').onclick = () => openForm();
  $('f').onsubmit = save;
  $('cancel').onclick = $('closeBackup').onclick = closeScreen;
  $('del').onclick = remove;
  $('name').oninput = suggest;
  $('price').oninput = $('paid').oninput = debtLine;
  $('full').onclick = () => { $('paid').value = $('price').value; debtLine(); };
  $('openBackup').onclick = $('warnBtn').onclick = () => { showLast(); openScreen('backup'); };
  $('share').onclick = share;
  $('openDesign').onclick = () => openScreen('design');
  $('closeDesign').onclick = closeScreen;
  $('themes').onclick = e => {
    const b = e.target.closest('button');
    if (b) { pref.set('theme', b.dataset.t); setTheme(b.dataset.t); closeScreen(); }
  };
  $('download').onclick = download;
  $('restore').onclick = () => $('file').click();
  $('file').onchange = () => { if ($('file').files[0]) restore($('file').files[0]); $('file').value = ''; };
  render();
}
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
