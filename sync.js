'use strict';
/* Sinxronizasiya (Firebase). Qeydlər həmişə əvvəlcə telefona yazılır, sonra buluda göndərilir.
   İnternet olmayanda növbədə gözləyir. Silinən qeyd buludda «deleted» kimi işarələnir. */
const Sync = (() => {
  const SDK = 'https://www.gstatic.com/firebasejs/12.6.0/';
  const config = {
    apiKey: 'AIzaSyDzSRLdtQy4IHif8n7ADev7BCFFU_F1jnw',
    authDomain: 'turbo-game-e9d48.firebaseapp.com',
    projectId: 'turbo-game-e9d48',
    appId: '1:997225542803:web:63efb7ede12758872ac966'
  };
  const MAX_PHOTO = 900000; // buludda bir sənəd 1 MB-dan böyük ola bilməz
  let fs, auth, authApi, store, user = null, stops = [], queue = Promise.resolve();
  const waiting = { records: false, photos: false };
  let problem = '';

  function status() {
    let text;
    if (!fs) text = 'İnternet gözlənilir…';
    else if (!user) text = 'Daxil olmamısınız. Qeydlər yalnız bu cihazdadır.';
    else if (problem) text = problem;
    else if (waiting.records || waiting.photos) text = '⏳ Göndərilir… (internet olanda gedəcək)';
    else text = '✓ Sinxronlaşdırılıb';
    $('syncState').textContent = text;
    $('loginBox').hidden = !!user;
    $('logout').hidden = !user;
    $('who').textContent = user ? user.email : '';
    $('openSync').textContent = !user ? '☁️ Giriş' : problem ? '☁️ ⚠️' : (waiting.records || waiting.photos) ? '☁️ ⏳' : '☁️ ✓';
  }
  function fail(e) {
    problem = e && e.code === 'permission-denied'
      ? 'Bu hesaba icazə yoxdur.'
      : 'Sinxronizasiya alınmadı. Proqramı bağlayıb yenidən açın.';
    console.warn(e);
    status();
  }

  /* ---------- göndərmək ---------- */
  function send(kind, id, data) {
    fs.setDoc(fs.doc(store, kind, id), data).catch(fail);
  }
  async function sendPhoto(p) {
    let data = p.data;
    if (data.length > MAX_PHOTO) data = await shrink(await (await fetch(data)).blob());
    send('photos', p.id, { id: p.id, recordId: p.recordId, created: p.created, data });
  }
  function push(recs, photos) {
    if (!user) return;
    for (const r of recs) send('records', r.id, { ...r });
    for (const p of photos) sendPhoto(p).catch(fail);
  }
  function remove(recordId, photoIds) {
    if (!user) return;
    if (recordId) send('records', recordId, { id: recordId, deleted: true, updated: Date.now() });
    for (const id of photoIds) send('photos', id, { id, deleted: true });
  }

  /* ---------- qəbul etmək ---------- */
  async function applyRecords(docs) {
    const have = new Map((await readAll()).map(r => [r.id, r]));
    const put = [], del = [];
    for (const d of docs) {
      if (d.deleted) { if (have.has(d.id)) del.push(d.id); }
      else if (valid(d) && (!have.has(d.id) || d.updated > (have.get(d.id).updated || 0))) put.push(d);
    }
    if (!put.length && !del.length) return;
    await write(s => { put.forEach(r => s.put(r)); del.forEach(id => s.delete(id)); });
    records = await readAll();
    render();
  }
  async function applyPhotos(docs) {
    const have = new Set(await request(photoStore().getAllKeys()));
    const put = docs.filter(d => !d.deleted && validPhoto(d) && !have.has(d.id));
    const del = docs.filter(d => d.deleted && have.has(d.id));
    if (!put.length && !del.length) return;
    await write((s, p) => { put.forEach(x => p.put(x)); del.forEach(x => p.delete(x.id)); });
    await loadMarks();
    render();
    if (!$('form').hidden) showPhotos();
  }
  // Girişdən sonra bir dəfə: buludda olmayan (və ya köhnə qalan) qeydlər göndərilir.
  async function uploadMissing(kind, remote) {
    if (kind === 'records') {
      for (const r of await readAll()) {
        const x = remote.get(r.id);
        if (!x || (!x.deleted && (r.updated || 0) > (x.updated || 0))) push([r], []);
      }
    } else {
      for (const p of await allPhotos()) if (!remote.has(p.id)) await sendPhoto(p);
    }
  }
  function listen(kind) {
    let compared = false;
    return fs.onSnapshot(fs.collection(store, kind), { includeMetadataChanges: true }, snap => {
      waiting[kind] = snap.metadata.hasPendingWrites;
      problem = '';
      status();
      const changed = snap.docChanges().filter(c => c.type !== 'removed').map(c => c.doc.data());
      const compare = !compared && !snap.metadata.fromCache;
      if (compare) compared = true;
      const remote = compare ? new Map(snap.docs.map(d => [d.id, d.data()])) : null;
      queue = queue.then(async () => {
        await (kind === 'records' ? applyRecords(changed) : applyPhotos(changed));
        if (compare) await uploadMissing(kind, remote);
      }).catch(fail);
    }, fail);
  }

  /* ---------- giriş ---------- */
  async function login(event) {
    event.preventDefault();
    if (!fs) { toast('İnternet lazımdır'); return; }
    const email = $('email').value.trim(), password = $('password').value;
    if (!email || !password) { toast('E-poçt və parolu yazın'); return; }
    $('loginBtn').disabled = true;
    try {
      await authApi.signInWithEmailAndPassword(auth, email, password);
      $('password').value = '';
      toast('✓ Daxil oldunuz');
    } catch (e) {
      alert(e.code === 'auth/network-request-failed' ? 'İnternet yoxdur.'
        : e.code === 'auth/too-many-requests' ? 'Çox cəhd edildi. Bir az sonra yoxlayın.'
        : 'E-poçt və ya parol səhvdir.');
    } finally { $('loginBtn').disabled = false; }
  }
  let starting = false;
  async function start() {
    status();
    if (fs || starting) return;
    starting = true;
    try {
      const [appApi, a, f] = await Promise.all(
        ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(n => import(SDK + n)));
      const app = appApi.initializeApp(config);
      authApi = a;
      auth = a.getAuth(app);
      store = f.initializeFirestore(app, {
        localCache: f.persistentLocalCache({
          tabManager: f.persistentMultipleTabManager(), cacheSizeBytes: f.CACHE_SIZE_UNLIMITED
        })
      });
      fs = f;
      authApi.onAuthStateChanged(auth, u => {
        stops.forEach(stop => stop());
        stops = [];
        user = u;
        problem = '';
        waiting.records = waiting.photos = false;
        if (u) stops = [listen('records'), listen('photos')];
        status();
      });
    } catch (e) {
      console.warn(e); // internet yoxdur: proqram telefonda işləməyə davam edir
      addEventListener('online', () => location.reload(), { once: true });
    } finally { starting = false; }
  }
  function init() {
    $('openSync').onclick = () => openScreen('sync');
    $('closeSync').onclick = closeScreen;
    $('loginBox').onsubmit = login;
    $('logout').onclick = () => {
      if (confirm('Hesabdan çıxılsın? Qeydlər bu cihazda qalacaq, amma sinxronlaşmayacaq.')) authApi.signOut(auth);
    };
    start();
  }
  return { init, push, remove };
})();
