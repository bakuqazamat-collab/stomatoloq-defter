'use strict';
const $ = id => document.getElementById(id);
let db, records = [], editing = null, shown = 100, saving = false;
let withPhoto = new Set(), pending = [], formNo = 0, reading = 0, viewing = null;

/* ---------- yaddaş (IndexedDB) ---------- */
function openDb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open('stomatoloq', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('photos')) {
        d.createObjectStore('photos', { keyPath: 'id' }).createIndex('recordId', 'recordId');
      }
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
    r.onerror = () => fail(r.error);
  });
}
// Yazı yalnız tranzaksiya tam bitəndə uğurlu sayılır.
function write(action) {
  return new Promise((ok, fail) => {
    const t = db.transaction(['records', 'photos'], 'readwrite');
    action(t.objectStore('records'), t.objectStore('photos'));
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
function request(r) {
  return new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
}
const photoStore = () => db.transaction('photos').objectStore('photos');
const photosOf = recordId => request(photoStore().index('recordId').getAll(recordId));
const allPhotos = () => request(photoStore().getAll());
// Hansı qeyddə şəkil var (şəkillərin özünü yükləmədən).
function loadMarks() {
  return new Promise((ok, fail) => {
    const found = new Set(), r = photoStore().index('recordId').openKeyCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) { withPhoto = found; ok(); return; }
      found.add(c.key);
      c.continue();
    };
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
  row.append(el('span', 'name', withPhoto.has(r.id) ? r.name + ' 📷' : r.name), el('span', 'work', r.work), el('span', 'num', num(r.price)),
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
function hideScreens() { $('form').hidden = $('backup').hidden = $('design').hidden = $('viewer').hidden = $('sync').hidden = true; }
const closeScreen = () => history.back();
addEventListener('popstate', () => {
  // «Geri» şəkildən formaya qaytarır, yazılanlar itmir.
  if (!$('viewer').hidden) $('viewer').hidden = true;
  else hideScreens();
});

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
  pending = [];
  formNo++;
  showPhotos();
  openScreen('form');
}

/* ---------- rentgen şəkilləri ---------- */
// Şəkil kiçildilir ki, telefonda az yer tutsun, amma rentgen aydın qalsın.
function shrink(file) {
  return new Promise((ok, fail) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      let side = 2000, data;
      do {
        const k = Math.min(1, side / Math.max(img.width, img.height));
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#000';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        data = c.toDataURL('image/jpeg', 0.85);
        side = Math.round(side * 0.85);
      } while (data.length > 850000 && side > 500);
      URL.revokeObjectURL(url);
      data.startsWith('data:image/') ? ok(data) : fail(new Error('boş'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('şəkil deyil')); };
    img.src = url;
  });
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
async function addPhotos(files) {
  const no = formNo;
  reading++;
  try {
    for (const f of files) {
      try {
        const data = await shrink(f);
        if (no !== formNo) return;
        pending.push({ id: newId(), created: Date.now(), data });
      } catch { toast('Bu şəkil açılmadı'); }
    }
  } finally { reading--; }
  showPhotos();
}
function thumb(photo, label) {
  const b = el('button', 'thumb');
  b.type = 'button';
  const img = el('img');
  img.src = photo.data;
  img.alt = 'Rentgen';
  b.append(img, el('small', '', label));
  b.onclick = () => openViewer(photo);
  return b;
}
// Bu qeydin şəkilləri və eyni xəstənin əvvəlki şəkilləri.
async function showPhotos() {
  const no = formNo, name = norm($('name').value);
  const ids = new Set(editing ? [editing.id] : []);
  if (name) for (const r of records) if (norm(r.name) === name) ids.add(r.id);
  const saved = [];
  try {
    for (const id of ids) if (withPhoto.has(id)) saved.push(...await photosOf(id));
  } catch { toast('Şəkillər açılmadı'); }
  if (no !== formNo || name !== norm($('name').value)) return;
  const box = $('photos');
  box.textContent = '';
  for (const p of pending) box.append(thumb(p, 'Yeni'));
  for (const p of saved.sort((a, b) => b.created - a.created)) {
    const r = records.find(x => x.id === p.recordId);
    box.append(thumb(p, r ? showDate(r.date) : ''));
  }
}
function openViewer(photo) {
  viewing = photo;
  $('big').src = photo.data;
  $('big').classList.remove('zoom');
  openScreen('viewer');
}
async function removePhoto() {
  if (!viewing || !confirm('Bu şəkil silinsin?')) return;
  const i = pending.indexOf(viewing);
  try {
    if (i >= 0) pending.splice(i, 1);
    else {
      const id = viewing.id;
      await write((s, p) => p.delete(id));
      Sync.remove(null, [id]);
      await loadMarks();
      render();
    }
    closeScreen();
    showPhotos();
  } catch { alert('Silinmədi, yenidən cəhd edin.'); }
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
    b.onclick = () => { $('name').value = n; box.textContent = ''; showPhotos(); };
    box.append(b);
  }
}
async function save(event) {
  event.preventDefault();
  if (saving) return;
  if (reading) { toast('Şəkil yüklənir, bir az gözləyin'); return; }
  const name = $('name').value.replace(/\s+/g, ' ').trim();
  const price = toQepik($('price').value), paid = toQepik($('paid').value);
  if (!name) { toast('Xəstənin adını yazın'); $('name').focus(); return; }
  if (price === null || paid === null) { toast('Pulu yalnız rəqəmlə yazın'); return; }
  const r = {
    id: editing ? editing.id : newId(),
    created: editing ? editing.created : Date.now(),
    updated: Date.now(),
    name, work: $('work').value.trim(), price, paid,
    date: $('date').value || today()
  };
  saving = true;
  try {
    const added = pending.map(photo => ({ ...photo, recordId: r.id }));
    await write((s, p) => {
      s.put(r);
      for (const photo of added) p.put(photo);
    });
    Sync.push([r], added);
    pending = [];
    records = await readAll();
    await loadMarks();
    closeScreen();
    render();
    toast('✓ Yadda saxlanıldı');
  } catch {
    alert('Yadda saxlanılmadı! Telefonda boş yer olduğunu yoxlayın və yenidən basın.');
  } finally { saving = false; }
}
async function remove() {
  if (!editing || !confirm(`${editing.name}: bu qeyd və onun şəkilləri silinsin? Geri qaytarmaq olmayacaq.`)) return;
  try {
    const id = editing.id;
    const photos = await photosOf(id);
    await write((s, p) => { s.delete(id); for (const photo of photos) p.delete(photo.id); });
    Sync.remove(id, photos.map(photo => photo.id));
    records = await readAll();
    await loadMarks();
    closeScreen();
    render();
    toast('Qeyd silindi');
  } catch { alert('Silinmədi, yenidən cəhd edin.'); }
}

/* ---------- ehtiyat nüsxə ---------- */
async function backupFile() {
  const head = JSON.stringify({ app: 'stomatoloq', version: 2, saved: new Date().toISOString(), records });
  // Şəkillər hissə-hissə yazılır ki, fayl böyük olanda yaddaş çatsın.
  const parts = [head.slice(0, -1), ',"photos":['];
  (await allPhotos()).forEach((p, i) => parts.push((i ? ',' : '') + JSON.stringify(p)));
  parts.push(']}');
  return new File(parts, `defter-${today()}.json`, { type: 'application/json' });
}
function backupDone() { pref.set('lastBackup', String(Date.now())); renderWarn(); showLast(); }
async function download() {
  let f;
  try { f = await backupFile(); }
  catch { alert('Nüsxə hazırlanmadı, yenidən cəhd edin.'); return; }
  const a = el('a');
  a.href = URL.createObjectURL(f);
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  backupDone();
  toast('Nüsxə «Yükləmələr» qovluğundadır');
}
async function share() {
  // Bəzi telefonlar .json faylı göndərmir, ona görə mətn faylı kimi göndərilir.
  let f;
  try { f = new File([await backupFile()], `defter-${today()}.txt`, { type: 'text/plain' }); }
  catch { alert('Nüsxə hazırlanmadı, yenidən cəhd edin.'); return; }
  if (!navigator.canShare || !navigator.canShare({ files: [f] })) return download();
  try { await navigator.share({ files: [f] }); backupDone(); }
  catch (e) { if (e.name !== 'AbortError') download(); }
}
const valid = r => r && typeof r.id === 'string' && typeof r.name === 'string' && typeof r.work === 'string'
  && Number.isInteger(r.price) && Number.isInteger(r.paid) && /^\d{4}-\d{2}-\d{2}$/.test(r.date);

const validPhoto = p => p && typeof p.id === 'string' && typeof p.recordId === 'string'
  && typeof p.data === 'string' && p.data.startsWith('data:image/');

// Qaytarma heç nəyi silmir: yalnız çatışmayanları və daha yeni olanları əlavə edir.
async function restore(file) {
  let incoming, photos;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'stomatoloq' || !Array.isArray(data.records)) throw new Error();
    incoming = data.records.filter(valid);
    photos = (Array.isArray(data.photos) ? data.photos : []).filter(validPhoto);
  } catch { alert('Bu fayl dəftərin nüsxəsi deyil.'); return; }
  const have = new Map(records.map(r => [r.id, r]));
  const fresh = incoming.filter(r => !have.has(r.id) || (r.updated || 0) > (have.get(r.id).updated || 0));
  try {
    await write((s, p) => { fresh.forEach(r => s.put(r)); photos.forEach(x => p.put(x)); });
    Sync.push(fresh, photos);
    records = await readAll();
    await loadMarks();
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
    await loadMarks();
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
  $('name').oninput = () => { suggest(); showPhotos(); };
  $('addPhoto').onclick = () => $('photoFile').click();
  $('photoFile').onchange = () => { addPhotos([...$('photoFile').files]); $('photoFile').value = ''; };
  $('closeViewer').onclick = closeScreen;
  $('delPhoto').onclick = removePhoto;
  $('big').onclick = () => $('big').classList.toggle('zoom');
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
  Sync.init();
}
start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
