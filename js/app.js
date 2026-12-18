// =====================================================================
//  app.js — Uygulamanın tamamı
//  Bölümler:
//   1) Yardımcılar          5) Ekranlar: Hareketler (+ filtreler)
//   2) Varsayılan veriler   6) Ekranlar: Rapor (+ hesap bakiyeleri)
//   3) Durum ve kategori    7) Ekranlar: Ayarlar (kategori, hesap, kişi, veri)
//   4) Ekranlar: Ekle       8) Excel / yedek dışa aktarma
//  Diğer dosyalar: receipt.js (fiş okutma), photos.js (eski sürümde eklenen fotoğraflar), import.js (ekstre)
//
//  Kayıt türleri: 'gider', 'gelir', 'transfer'
//  Transfer: paymentId (nereden) → toId (nereye). Gelir/gider toplamlarına girmez,
//  sadece hesap bakiyelerini değiştirir. Kredi kartı borcu ödemesi = banka → kart transferi.
// =====================================================================
'use strict';

// ---------------------------------------------------------------------
// 1) YARDIMCILAR
// ---------------------------------------------------------------------
const $ = (sel, el = document) => el.querySelector(sel);
const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2));
const moneyFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const money = (n) => moneyFmt.format(n || 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function todayISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz',
  'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const monthLabel = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
function shiftMonth(ym, delta) {
  const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function dayLabel(iso) {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' });
}

// "1.234,56" / "12,5" / "12.5" / "1.500" → sayı
function parseAmount(str) {
  let s = String(str || '').trim().replace(/\s|₺|TL/gi, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // binlik ayraç
  return Math.round(parseFloat(s) * 100) / 100;
}

// 1738.85 → "1.738,85" (tutar kutusu için)
function amountText(n) {
  return n == null || isNaN(n) ? '' : n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function toast(msg, ms = 1800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------
// 2) VARSAYILAN VERİLER (ilk açılışta bir kez yüklenir, sonra Ayarlar'dan değiştirilebilir)
// ---------------------------------------------------------------------
const DEFAULT_CATEGORIES = {
  gider: [
    ['Market'],
    ['Yeme-İçme', ['Restoran', 'Kafe', 'Paket servis']],
    ['Ulaşım', ['Yakıt', 'Toplu taşıma', 'Taksi', 'Otopark']],
    ['Ev', ['Kira', 'Aidat', 'Fatura', 'Eşya']],
    ['Sağlık', ['İlaç', 'Doktor']],
    ['Giyim'],
    ['Eğlence', ['Sinema', 'Abonelik']],
    ['Eğitim'],
    ['Kişisel bakım'],
    ['Hediye'],
    ['Diğer'],
  ],
  gelir: [['Maaş'], ['Ek gelir'], ['Diğer gelir']],
};
// [ad, tür]  tür: 'nakit' | 'banka' | 'kart' (kredi kartı)
const DEFAULT_PAYMENTS = [['Nakit', 'nakit'], ['Enpara Kredi Kartı', 'kart'], ['Kuveyt Türk Kredi Kartı', 'kart'], ['Banka Kartı', 'banka']];
const KIND_LABEL = { nakit: 'Nakit', banka: 'Banka Hesabı', kart: 'Kredi Kartı', dis: 'Hesap Dışı' };
// Hesap Dışı: gelir/gider raporlara girer ama hiçbir bakiyeye yansımaz (ör. eşin maaşı)
const isExt = (pid) => payById(pid)?.kind === 'dis';
const TYPE_LABEL = { gider: 'Gider', gelir: 'Gelir', transfer: 'Transfer' };

// ---------------------------------------------------------------------
// 3) DURUM VE KATEGORİ YARDIMCILARI
// ---------------------------------------------------------------------
const S = {
  transactions: [],
  categories: [],   // {id, name, type:'gider'|'gelir', parentId|null, order, archived}
  payments: [],     // hesaplar/ödeme türleri: {id, name, kind, opening (başlangıç bakiyesi; kartta borç eksi), order, archived}
  persons: [],      // {id, name, order, archived} — harcamanın KİMİN için yapıldığı
  meta: {},         // {lastPaymentId, lastBackupAt}
  tab: 'add',
  draft: null,      // Ekle ekranındaki form
  month: todayISO().slice(0, 7),
  settingsType: 'gider',
  settingsPage: null,   // null: ayarlar menüsü; 'cats' | 'pays' | 'persons'
  catOpen: new Set(),   // ayarlarda açık olan kategori dalları
  filter: { q: '', type: '', accountId: '', categoryId: '', personId: '', status: '', allMonths: false },
};

const catById = (id) => S.categories.find(c => c.id === id);
const payById = (id) => S.payments.find(p => p.id === id);
const personById = (id) => S.persons.find(p => p.id === id);
const activePersons = () => S.persons.filter(p => !p.archived).sort(byName);
const personNames = (t) => (t.personIds || []).map(id => personById(id)?.name || '?').join(', ');
// Kaydın kalemleri: bölünmüş fişte her kalem ayrı tutar/kategori/kişi; bölünmemişse tek kalem.
function parts(t) {
  if (t.splits?.length) return t.splits;
  return [{ amount: t.amount, categoryId: t.categoryIds[0] || null, personIds: t.personIds || [] }];
}
// Kalemlerden özet: fn(kalem) → grup adı
const partShares = (fn) => (t) => parts(t).map(p => [fn(p.categoryId), p.amount]);
const rootName = (id) => id ? rootOf(id)?.name || '?' : 'Kategorisiz';
const pathName = (id) => id ? catPath(id) : 'Kategorisiz';
// Kişi özetinde her kalemin tutarı, o kalemin kişileri arasında EŞİT bölünür. Kişi yoksa "Ortak".
function personIdShares(t) { // kişi kimliğiyle; kişisiz kalem 'none' (Ortak)
  return parts(t).flatMap(p => {
    const ids = p.personIds || [];
    return ids.length ? ids.map(id => [id, p.amount / ids.length]) : [['none', p.amount]];
  });
}
function personShares(t) {
  return parts(t).flatMap(p => {
    const ids = p.personIds || [];
    if (!ids.length) return [['Ortak', p.amount]];
    return ids.map(id => [personById(id)?.name || '?', p.amount / ids.length]);
  });
}
// Sıralama: alfabetik (Türkçe); "Diğer…" ile başlayanlar en sonda
const byName = (a, b) => (/^diğer/i.test(a.name) - /^diğer/i.test(b.name)) || a.name.localeCompare(b.name, 'tr');
const childrenOf = (parentId, type, includeArchived = false) => S.categories
  .filter(c => c.parentId === parentId && c.type === type && (includeArchived || !c.archived))
  .sort(byName);
function ancestors(id) { // kökten kendisine kadar
  const out = [];
  let c = catById(id);
  while (c) { out.unshift(c); c = c.parentId ? catById(c.parentId) : null; }
  return out;
}
const catPath = (id) => ancestors(id).map(c => c.name).join(' › ') || '(silinmiş kategori)';
const rootOf = (id) => ancestors(id)[0];
const isAncestor = (a, b) => ancestors(b).some(c => c.id === a && c.id !== b); // a, b'nin atası mı?
function descendantIds(id) {
  const out = [];
  const walk = (pid) => S.categories.filter(c => c.parentId === pid).forEach(c => { out.push(c.id); walk(c.id); });
  walk(id);
  return out;
}
// Kaydın ekstreyle ilişkisi (Excel'de "Durum" sütunu)
// Kaydın nereden geldiğini gösteren küçük işaretler (listede ve formda)
//  F fişten okundu (turuncu) · E ekstreden eklendi (mor) · ✓ ekstreyle eşleşti (yeşil)
function sourceBadges(t) {
  let h = '';
  if (t.fromReceipt) h += '<span class="badge fis" title="Fişten okundu">F</span>';
  if (t.stmt || t.acct) h += t.source === 'ekstre'
    ? '<span class="badge stmtnew" title="Ekstreden eklendi">E</span>'
    : '<span class="badge" title="Ekstre ile eşleşti">✓</span>';
  return h;
}
const statusOf = (t) => t.stmt || t.acct ? (t.source === 'ekstre' ? 'Ekstreden Eklendi' : 'Ekstre İle Doğrulandı') : 'Elle Girildi';

// Firma adını karşılaştırılabilir hale getirir: "TRENDYOL.COM  ISTANBUL TR" → "TRENDYOL COM"
function merchantKey(desc) {
  return String(desc || '').toLocaleUpperCase('tr-TR')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(İSTANBUL|ISTANBUL|ANKARA|İZMİR|IZMIR|TR)\b/g, ' ')
    .replace(/[^A-ZÇĞİÖŞÜ ]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
// Öğrenilen kurallar: firma → kategori/kişi. Ekstre açıklaması olan bir kayıt kaydedildikçe güncellenir.
function learnRule(t) {
  const key = merchantKey(t.bankNote);
  if (!key || !t.categoryIds.length || t.splits?.length) return;
  (S.meta.rules ||= {})[key] = { categoryIds: [t.categoryIds[0]], personIds: [...(t.personIds || [])] };
}
function findRule(desc) {
  const key = merchantKey(desc), rules = S.meta.rules || {};
  if (rules[key]) return rules[key];
  // Tam eşleşme yoksa: biri diğeriyle başlıyorsa (en uzun olan)
  const hit = Object.keys(rules).filter(k => k.length >= 5 && (key.startsWith(k) || k.startsWith(key)))
    .sort((a, b) => b.length - a.length)[0];
  return hit ? rules[hit] : null;
}
// Hesaplar: türe göre (Nakit, Banka, Kart, Hesap Dışı), tür içinde alfabetik
const KIND_ORDER = { nakit: 0, banka: 1, kart: 2, dis: 3 };
const byPayment = (a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || byName(a, b);
const activePayments = () => S.payments.filter(p => !p.archived).sort(byPayment);

// Hesabın bakiyesi: başlangıç + gelirler − giderler ± transferler. Kredi kartında eksi = borç.
// Hesabın bakiyesi; tarih verilirse o güne kadarki (dahil), skip: sayılmayacak kayıt id'leri
function balanceOf(pid, until = null, skip = null) {
  until ||= todayISO(); // ileri tarihli kayıtlar (taksitler) günü gelince sayılır
  let b = payById(pid)?.opening || 0;
  for (const t of S.transactions) {
    if ((until && t.date > until) || skip?.has(t.id)) continue;
    if (t.type === 'transfer') { if (t.paymentId === pid) b -= t.amount; if (t.toId === pid) b += t.amount; }
    else if (t.paymentId === pid) b += t.type === 'gider' ? -t.amount : t.amount;
  }
  return Math.round(b * 100) / 100;
}
// Bakiyeyi eşitle: verilen tarihteki gerçek bakiye tutsun diye başlangıç bakiyesi kaydırılır.
// Geçmişe "fark gideri" yazılmaz, raporlar bozulmaz. Döndürür: eklenen fark.
async function setBalanceAt(pid, target, date, skip = null) {
  const p = payById(pid);
  const diff = Math.round((target - balanceOf(pid, date, skip)) * 100) / 100;
  if (!diff) return 0;
  p.opening = Math.round(((p.opening || 0) + diff) * 100) / 100;
  await DB.put('payments', p);
  return diff;
}

function balanceHtml(p) {
  const b = balanceOf(p.id);
  if (p.kind === 'dis') return `<b class="muted">Bakiyesi Tutulmaz</b>`;
  if (p.kind === 'kart') return b === 0 ? `<b class="muted">Borç Yok</b>`
    : b < 0 ? `<b class="gider">Borç ${money(-b)}</b>` : `<b class="gelir">Alacak ${money(b)}</b>`;
  return `<b class="${b < 0 ? 'gider' : ''}">${money(b)}</b>`;
}

// Net varlık: hesap dışı ve "varlığa dahil değil" hesaplar hariç. Eksi bakiye borçtur.
function worth() {
  let asset = 0, debt = 0, other = 0;
  for (const p of activePayments()) {
    if (p.kind === 'dis') continue;
    const b = balanceOf(p.id);
    if (p.noNet) { other += b; continue; }
    if (b > 0) asset += b; else debt -= b;
  }
  const r = (n) => Math.round(n * 100) / 100;
  return { asset: r(asset), debt: r(debt), net: r(asset - debt), other: r(other) };
}
function worthHtml() {
  const w = worth();
  return `<div class="totals worth">
      <div><small>Varlık</small><b>${money(w.asset)}</b></div>
      <div><small>Borç</small><b class="${w.debt ? 'gider' : ''}">${money(w.debt)}</b></div>
      <div><small>Net Varlık</small><b class="${w.net < 0 ? 'gider' : ''}">${money(w.net)}</b>${w.other ? `<small class="extnote">Hariç ${money(w.other)}</small>` : ''}</div>
    </div>`;
}

async function saveMeta() { await DB.put('meta', { id: 'meta', ...S.meta }); }

async function seedDefaults() {
  const cats = [];
  for (const type of ['gider', 'gelir']) {
    DEFAULT_CATEGORIES[type].forEach(([name, subs], i) => {
      const id = uid();
      cats.push({ id, name, type, parentId: null, order: i, archived: false });
      (subs || []).forEach((sub, j) => cats.push({ id: uid(), name: sub, type, parentId: id, order: j, archived: false }));
    });
  }
  const pays = DEFAULT_PAYMENTS.map(([name, kind], i) => ({ id: uid(), name, kind, opening: 0, order: i, archived: false }));
  await DB.putMany('categories', cats);
  await DB.putMany('payments', pays);
}

async function loadAll() {
  S.transactions = await DB.all('transactions');
  S.categories = await DB.all('categories');
  S.payments = await DB.all('payments');
  S.persons = await DB.all('persons');
  const meta = await DB.all('meta');
  S.meta = meta[0] || {};
  S.transactions.forEach(t => { t.personIds ||= []; t.photoIds ||= []; t.bankNote ??= ''; t.note ??= ''; });
  // Eski sürümden gelen hesaplara tür ver (addan tahmin; Ayarlar'dan değiştirilebilir)
  S.payments.forEach(p => {
    p.kind ||= /kredi/i.test(p.name) ? 'kart' : /nakit/i.test(p.name) ? 'nakit' : 'banka';
    p.opening ??= 0;
    p.cardLast4 ||= [];
  });
}

// ---------------------------------------------------------------------
// GENEL ÇİZİM
// ---------------------------------------------------------------------
// Ekranlar. import.js buraya 'import' ekranını ekler.
const VIEWS = { add: viewAdd, list: viewList, budget: () => S.budgetEdit ? viewBudgetEdit() : viewBudget(), report: viewReport, settings: viewSettings };
function render() {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === S.tab));
  // Yatay kayan seçim satırları: yeniden çizimde kaydırma konumu korunur
  const scroll = {};
  document.querySelectorAll('[data-row]').forEach(r => { scroll[r.dataset.row] = r.scrollLeft; });
  $('#view').innerHTML = VIEWS[S.tab]();
  document.querySelectorAll('[data-row]').forEach(r => {
    if (r.dataset.row in scroll) r.scrollLeft = scroll[r.dataset.row];
    else { const on = r.querySelector('.chip.on, .chip.part'); if (on) r.scrollLeft = on.offsetLeft - r.offsetLeft - 16; }
  });
  if (S.tab !== 'add') loadXLSX(); // paylaşım hızlı olsun diye önceden yükle
  hydratePhotos(); // fotoğraf küçük resimlerini doldur (photos.js)
}

function go(tab) { S.tab = tab; render(); window.scrollTo(0, 0); }

function monthNav() {
  return `<div class="monthnav">
    <button data-act="month" data-d="-1">‹</button>
    <strong>${monthLabel(S.month)}</strong>
    <button data-act="month" data-d="1">›</button>
  </div>`;
}

// ---------------------------------------------------------------------
// 4) EKLE EKRANI (hızlı giriş)
// ---------------------------------------------------------------------
function newDraft(keep = {}) {
  return {
    id: null,
    type: keep.type || 'gider',
    amount: '',
    paymentId: keep.paymentId || S.meta.lastPaymentId || activePayments()[0]?.id || null,
    toId: null,       // sadece transferde: nereye
    categoryIds: [],
    photoIds: [],
    personIds: [],
    expanded: null,
    date: todayISO(),
    note: '',
    bankNote: '',
  };
}

function viewAdd() {
  const d = S.draft || (S.draft = newDraft());
  const pays = activePayments().map(p =>
    `<button class="chip ${p.id === d.paymentId ? 'on' : ''}" data-act="pay" data-id="${p.id}">${esc(p.name)}</button>`).join('');

  // Kategori: tek seçim kutusu. "Böl" ile fiş kalemlere ayrılır (her kalem ayrı kategori/kişi).
  const personOpts = (sel) => `<option value="">Kişi</option>` + activePersons().map(p =>
    `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  let catBlock;
  if (d.splits) {
    const rest = splitRest(d);
    const n = d.splits.length;
    catBlock = `<h3 class="hrow">Kalemler <button class="mini" data-act="splitOff">Birleştir</button></h3>
      <div class="splits">${d.splits.map((l, i) => `
        <div class="splitline">
          ${i < n - 1
            ? `<input class="splitamt" data-i="${i}" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(l.amount)}">`
            : `<output id="splitRest" class="splitamt ${rest < 0 ? 'bad' : ''}">${amountText(rest)}</output>`}
          <select class="sel splitcat" data-i="${i}">${catOptions(d.type, l.categoryId)}</select>
          ${activePersons().length ? `<select class="sel splitper" data-i="${i}">${personOpts(l.personId)}</select>` : ''}
          <button class="x" data-act="splitDel" data-i="${i}" aria-label="Sil">✕</button>
        </div>`).join('')}</div>
      <button class="ghost wide" data-act="splitAdd">＋ Kalem</button>`;
  } else {
    catBlock = `<h3 class="hrow">Kategori <button class="mini" data-act="splitOn">Böl</button></h3>
      <select id="cat" class="sel">${catOptions(d.type, d.categoryIds[0])}</select>`;
  }

  const persons = activePersons().map(p =>
    `<button class="chip ${d.personIds.includes(p.id) ? 'on' : ''}" data-act="person" data-id="${p.id}">${esc(p.name)}</button>`).join('');

  const toChips = activePayments().filter(p => p.id !== d.paymentId).map(p =>
    `<button class="chip ${p.id === d.toId ? 'on' : ''}" data-act="payTo" data-id="${p.id}">${esc(p.name)}</button>`).join('');

  const badges = d.id || d.fromReceipt ? sourceBadges({ ...(S.transactions.find(t => t.id === d.id) || {}), fromReceipt: d.fromReceipt }) : '';
  const src = badges ? `<div class="srcline" data-act="ocrText">${badges}</div>` : '';
  const body = d.type === 'transfer' ? `
    <h3>Nereden</h3>
    <div class="chips" data-row="pay">${pays}</div>
    <h3>Nereye</h3>
    <div class="chips" data-row="to">${toChips}</div>
    ${src}
  ` : `
    <h3>${d.type === 'gelir' ? 'Hangi Hesaba' : 'Ödeme Türü'}</h3>
    <div class="chips" data-row="pay">${pays}</div>
    ${src}

    ${catBlock}

    ${d.splits ? '' : `<h3>Kişi</h3>
    ${persons ? `<div class="chips" data-row="person">${persons}</div>`
      : `<p class="muted"><a href="#" data-act="goPersons">Kişi Ekle</a></p>`}`}
  `;

  const backupWarn = backupReminder();
  return `
  <section class="add">
    ${d.id ? '' : recurWarnings() + cardWarnings()}
    ${backupWarn}
    <div class="seg">
      <button class="${d.type === 'gider' ? 'on gider' : ''}" data-act="type" data-v="gider">Gider</button>
      <button class="${d.type === 'gelir' ? 'on gelir' : ''}" data-act="type" data-v="gelir">Gelir</button>
      <button class="${d.type === 'transfer' ? 'on transfer' : ''}" data-act="type" data-v="transfer">Transfer</button>
    </div>
    <div class="amountrow">
      ${d.type === 'gider' ? `<button class="refundbtn ${d.refund ? 'on' : ''}" data-act="refund" title="İade">↩︎<span>İade</span></button>` : ''}
      <input id="amount" class="amount ${d.type}${d.type === 'gider' && d.refund ? ' iade' : ''}" inputmode="decimal" autocomplete="off"
        placeholder="0,00 ₺" value="${esc(d.amount)}">
      ${d.id ? '' : `<button class="repeatbtn ${d.repeatOpen ? 'on' : ''} ${d.type === 'transfer' ? 'solo' : ''}" data-act="repeatToggle" title="Tekrar">↻</button>`}
      ${d.type !== 'transfer' ? `<label class="scanbtn" title="Fiş Okut">${SCAN_ICON}
        <input type="file" id="receiptFile" accept="image/*" hidden></label>` : ''}
      <div class="scanbar"><div></div></div>
    </div>
    ${d.id ? editInfoLine(d) : repeatRow(d)}
    ${body}
    ${d.photoIds.length ? `<h3>Fotoğraf</h3>${photoPicker(d.photoIds)}` : ''}

    <details open>
      <summary>Tarih ve Notlar</summary>
      <label>Tarih <input id="date" type="date" value="${d.date}"></label>
      <label>Notum <input id="note" type="text" value="${esc(d.note)}"></label>
      <label>Ekstre Açıklaması <input id="bankNote" type="text" value="${esc(d.bankNote)}"></label>
    </details>

    <button class="primary" data-type="${d.type}" data-act="save">${d.id ? 'Güncelle' : 'Kaydet'}</button>
    ${d.id ? `<div class="row2">
      <button class="ghost" data-act="cancelEdit">Vazgeç</button>
      <button class="danger" data-act="delete">Sil</button></div>` : ''}
  </section>`;
}

function stmtButton() {
  return `<label class="ghost wide filebtn">📄 Ekstre veya Hesap Hareketi Yükle
    <input type="file" id="stmtFile" accept=".pdf,application/pdf" hidden></label>`;
}

function backupReminder() {
  if (!S.transactions.length) return '';
  const last = S.meta.lastBackupAt ? new Date(S.meta.lastBackupAt) : null;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  if (days !== null && days < 14) return '';
  return `<div class="warn" data-act="goBackup">⚠︎ ${days === null ? 'Henüz hiç yedek almadın.' : `Son yedek ${days} gün önce.`}
    Veriler sadece bu telefonda. Yedek almak için dokun.</div>`;
}

// Kategori seçenekleri: "Ev", "Ev › Kira" ... (arşivlenmiş ama seçili olan da görünür)
function catOptions(type, selected, emptyLabel = 'Kategori Seç') {
  const out = [];
  const walk = (parent, prefix) => childrenOf(parent, type).forEach(c => {
    const label = prefix ? `${prefix} › ${c.name}` : c.name;
    out.push(`<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(label)}</option>`);
    walk(c.id, label);
  });
  walk(null, '');
  if (selected && !out.some(o => o.includes(`"${selected}"`))) out.unshift(`<option value="${selected}" selected>${esc(catPath(selected))}</option>`);
  return `<option value="">${emptyLabel}</option>` + out.join('');
}

// Bölünmüş fişte son kalem = toplam − diğer kalemler
function splitRest(d) {
  const total = Math.abs(parseAmount(d.amount) || 0);
  const others = d.splits.slice(0, -1).reduce((a, l) => a + Math.abs(parseAmount(l.amount) || 0), 0);
  return Math.round((total - others) * 100) / 100;
}

async function saveDraft() {
  const d = S.draft;
  readDraftInputs();
  let amount = parseAmount(d.amount);
  if (!amount) { toast('Tutar gir'); $('#amount')?.focus(); return; }
  // İade: giderin eksisi olarak saklanır, o kategorinin giderini azaltır (eksi yazmak da iade sayılır)
  if (d.type === 'gider') amount = (d.refund || amount < 0) ? -Math.abs(amount) : Math.abs(amount);
  const isTransfer = d.type === 'transfer';
  if (isTransfer && (!d.toId || d.toId === d.paymentId)) { toast('Nereye gideceğini seç'); return; }
  if (isTransfer && amount < 0) { toast('Transfer tutarı eksi olamaz'); return; }
  let splits;
  if (!isTransfer && d.splits) {
    const sign = amount < 0 ? -1 : 1;
    const rest = splitRest(d);
    const amts = d.splits.map((l, i) => i < d.splits.length - 1 ? Math.abs(parseAmount(l.amount) || 0) : rest);
    if (amts.some(a => a <= 0)) { toast(rest <= 0 ? 'Kalemler Toplamı Aşıyor' : 'Kalem Tutarı Gir'); return; }
    splits = d.splits.map((l, i) => ({ amount: sign * amts[i], categoryId: l.categoryId || null, personIds: l.personId ? [l.personId] : [] }));
  }
  const existing = d.id ? S.transactions.find(t => t.id === d.id) : null;
  const t = {
    id: d.id || uid(),
    date: d.date || todayISO(),
    type: d.type,
    amount,
    paymentId: d.paymentId,
    toId: isTransfer ? d.toId : undefined,
    categoryIds: isTransfer ? [] : splits ? [...new Set(splits.map(x => x.categoryId).filter(Boolean))] : d.categoryIds.slice(0, 1),
    personIds: isTransfer ? [] : splits ? [...new Set(splits.flatMap(x => x.personIds))] : [...d.personIds],
    splits,
    photoIds: [...d.photoIds],
    note: (d.note || '').trim(),
    bankNote: (d.bankNote || '').trim(),
    source: existing?.source || 'manuel',
    fromReceipt: d.fromReceipt || existing?.fromReceipt || undefined,
    stmt: existing?.stmt,
    acct: existing?.acct,
    inst: existing?.inst,
    recurId: existing?.recurId,
    recurPeriod: existing?.recurPeriod,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  let msg = null;
  if (existing) { await DB.put('transactions', t); Object.assign(existing, t); }
  else msg = await saveRepeat(d, t);
  if (!isExt(d.paymentId)) S.meta.lastPaymentId = d.paymentId; // varsayılan hesap Hesap Dışı olmasın
  learnRule(t);
  if (d.receiptMerchant) learnRule({ ...t, bankNote: d.receiptMerchant }); // fişteki firma adı → kategori
  await saveMeta();
  toast(existing ? 'Güncellendi' : msg || `${isRefund(t) ? 'İade ' : ''}Kaydedildi: ${money(Math.abs(amount))}`);
  S.draft = newDraft({ type: d.type, paymentId: isExt(d.paymentId) ? null : d.paymentId });
  if (existing) { S.month = t.date.slice(0, 7); go('list'); } else render();
}

function readDraftInputs() {
  const d = S.draft;
  if (!d) return;
  if ($('#amount')) d.amount = $('#amount').value;
  document.querySelectorAll('input.splitamt').forEach(el => { d.splits[+el.dataset.i].amount = el.value; });
  if ($('#date')) d.date = $('#date').value;
  if ($('#note')) d.note = $('#note').value;
  if ($('#bankNote')) d.bankNote = $('#bankNote').value;
}

function editTransaction(id) {
  const t = S.transactions.find(x => x.id === id);
  if (!t) return;
  S.draft = {
    id: t.id, type: t.type, amount: amountText(Math.abs(t.amount)), refund: t.type === 'gider' && t.amount < 0, paymentId: t.paymentId, toId: t.toId || null,
    photoIds: [...(t.photoIds || [])],
    categoryIds: [...t.categoryIds], personIds: [...(t.personIds || [])],
    splits: t.splits?.length ? t.splits.map(x => ({ amount: amountText(Math.abs(x.amount)), categoryId: x.categoryId || '', personId: x.personIds?.[0] || '' })) : null,
    date: t.date, note: t.note || '', bankNote: t.bankNote || '', fromReceipt: t.fromReceipt,
  };
  go('add');
}

async function deleteTransaction(id) {
  const tx = S.transactions.find(t => t.id === id);
  if (tx?.inst) return openModal(`<h3>${instLabel(tx)} · Sil</h3>
    <button class="danger wide" data-act="instDelete">Sadece Bu Taksit</button>
    <button class="danger wide" data-act="instDelete" data-all="1">Tüm Taksitler</button>
    <button class="ghost wide" data-act="close">Vazgeç</button>`);
  if (!confirm('Bu kayıt silinsin mi?')) return;
  await DB.del('transactions', id);
  S.transactions = S.transactions.filter(t => t.id !== id);
  S.draft = newDraft();
  toast('Silindi');
  go('list');
}

// ---------------------------------------------------------------------
// 5) KAYITLAR EKRANI
// ---------------------------------------------------------------------
const txOfMonth = (ym) => S.transactions.filter(t => t.date.startsWith(ym));
function totalsHtml(list) {
  const tot = totals(list);
  const ext = (type) => list.filter(t => t.type === type && isExt(t.paymentId)).reduce((s, t) => s + t.amount, 0);
  const note = (v) => v ? `<small class="extnote">Hesap Dışı ${money(v)}</small>` : '';
  return `<div class="totals">
      <div><small>Gelir</small><b class="gelir">${money(tot.gelir)}</b>${note(ext('gelir'))}</div>
      <div><small>Gider</small><b class="gider">${money(tot.gider)}</b>${note(ext('gider'))}</div>
      <div><small>Net</small><b>${money(tot.net)}</b></div>
    </div>`;
}
// Hesap filtresinde: o hesaba giren / çıkan para (transferler ve iadeler dahil).
// Gelir/Gider aile bütçesi içindir; transfer gelir sayılmaz ama hesaba giriştir.
function accountFlowHtml(list, pid) {
  let inn = 0, out = 0;
  for (const t of list) {
    const d = t.type === 'transfer' ? (t.toId === pid ? t.amount : t.paymentId === pid ? -t.amount : 0)
      : t.paymentId !== pid ? 0 : t.type === 'gelir' ? t.amount : -t.amount;
    if (d > 0) inn += d; else out -= d;
  }
  const card = payById(pid)?.kind === 'kart';
  if (card) { // kartta: harcama (iadeler düşülmüş) ve karta yapılan ödemeler ayrı
    const net = inn - out;
    out = list.filter(t => t.type === 'gider' && t.paymentId === pid).reduce((s, t) => s + t.amount, 0);
    inn = net + out;
  }
  return `<div class="totals">
      <div><small>${card ? 'Ödenen' : 'Giren'}</small><b class="gelir">${money(inn)}</b></div>
      <div><small>${card ? 'Harcanan' : 'Çıkan'}</small><b class="gider">${money(out)}</b></div>
      <div><small>Fark</small><b>${money(inn - out)}</b></div>
    </div>`;
}
function totals(list) {
  const gelir = list.filter(t => t.type === 'gelir').reduce((s, t) => s + t.amount, 0);
  const gider = list.filter(t => t.type === 'gider').reduce((s, t) => s + t.amount, 0);
  return { gelir, gider, net: gelir - gider };
}
const isRefund = (t) => t.type === 'gider' && t.amount < 0; // iade: eksi gider
const signed = (t) => t.type === 'gider' ? -t.amount : t.amount;
const txTitle = (t) => t.type === 'transfer'
  ? `${payById(t.paymentId)?.name || '?'} → ${payById(t.toId)?.name || '?'}`
  : t.splits?.length ? `${pathName(t.splits[0].categoryId)} +${t.splits.length - 1}`
  : t.categoryIds.length ? t.categoryIds.map(catPath).join(', ') : 'Kategorisiz';

// ---------- Filtreler ----------
function applyFilters(list) {
  const f = S.filter;
  const q = f.q.trim().toLocaleLowerCase('tr-TR');
  const catSet = f.categoryId && f.categoryId !== 'none' ? new Set([f.categoryId, ...descendantIds(f.categoryId)]) : null;
  return list.filter(t => {
    if (f.type && t.type !== f.type) return false;
    if (f.accountId && t.paymentId !== f.accountId && t.toId !== f.accountId) return false;
    if (f.categoryId === 'none' && (t.type === 'transfer' || t.categoryIds.length)) return false;
    if (catSet && !t.categoryIds.some(id => catSet.has(id))) return false;
    if (f.personId === 'none' && (t.type === 'transfer' || t.personIds.length)) return false;
    if (f.personId && f.personId !== 'none' && !t.personIds.includes(f.personId)) return false;
    if (f.status === 'Fişten Okundu') { if (!t.fromReceipt) return false; }
    else if (f.status && statusOf(t) !== f.status) return false;
    if (q) {
      const hay = [txTitle(t), t.note, t.bankNote, personNames(t), payById(t.paymentId)?.name,
        String(t.amount).replace('.', ','), money(t.amount)].join(' ').toLocaleLowerCase('tr-TR');
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
const filteredList = () => applyFilters(S.filter.allMonths ? S.transactions : txOfMonth(S.month))
  .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
const STATUSES = ['Elle Girildi', 'Ekstre İle Doğrulandı', 'Ekstreden Eklendi', 'Fişten Okundu'];

function filterPills() {
  const f = S.filter, out = [];
  if (f.allMonths) out.push(['allMonths', 'Tüm Aylar']);
  if (f.type) out.push(['type', TYPE_LABEL[f.type]]);
  if (f.accountId) out.push(['accountId', payById(f.accountId)?.name || '?']);
  if (f.categoryId) out.push(['categoryId', f.categoryId === 'none' ? 'Kategorisiz' : catPath(f.categoryId)]);
  if (f.personId) out.push(['personId', f.personId === 'none' ? 'Ortak' : personById(f.personId)?.name || '?']);
  if (f.status) out.push(['status', f.status]);
  return out;
}

function filterForm() {
  const f = S.filter;
  const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
  // Kategoriler: Gider / Gelir başlıkları altında, ana kategori ve altındakiler alfabetik
  const catGroup = (type, title) => {
    const out = [];
    const walk = (parent, prefix) => childrenOf(parent, type, true).forEach(c => {
      const label = prefix ? `${prefix} › ${c.name}` : c.name;
      out.push(opt(c.id, label, f.categoryId)); walk(c.id, label);
    });
    walk(null, '');
    return out.length ? `<optgroup label="${title}">${out.join('')}</optgroup>` : '';
  };
  openModal(`
    <h3>Filtrele</h3>
    <label>Tür <select id="fType">${opt('', 'Hepsi', f.type)}${Object.entries(TYPE_LABEL).map(([k, v]) => opt(k, v, f.type)).join('')}</select></label>
    <label>Hesap <select id="fAcc">${opt('', 'Hepsi', f.accountId)}${[...S.payments].sort(byPayment).map(p => opt(p.id, p.name, f.accountId)).join('')}</select></label>
    <label>Kategori <select id="fCat">${opt('', 'Hepsi', f.categoryId)}${opt('none', 'Kategorisiz', f.categoryId)}${catGroup('gider', 'Gider')}${catGroup('gelir', 'Gelir')}</select></label>
    <label>Kişi <select id="fPerson">${opt('', 'Hepsi', f.personId)}${opt('none', 'Ortak', f.personId)}${[...S.persons].sort(byName).map(p => opt(p.id, p.name, f.personId)).join('')}</select></label>
    <label>Durum <select id="fStatus">${opt('', 'Hepsi', f.status)}${STATUSES.map(s => opt(s, s, f.status)).join('')}</select></label>
    <label class="check"><input type="checkbox" id="fAll" ${f.allMonths ? 'checked' : ''}> Tüm Aylar</label>
    <button class="primary" data-act="filterApply">Uygula</button>
    <button class="ghost wide" data-act="filterReset">Temizle</button>`);
}

function listBody() {
  const list = filteredList();
  const tot = totals(list);
  const byDay = {};
  list.forEach(t => (byDay[t.date] ||= []).push(t));
  const days = Object.keys(byDay).map(day => `
    <h4 class="day">${dayLabel(day)}</h4>
    ${byDay[day].map(t => `
      <button class="tx" data-type="${isRefund(t) ? 'iade' : t.type}" data-act="edit" data-id="${t.id}">
        <div class="txmain">
          <div class="txcat">${sourceBadges(t)}${t.photoIds?.length ? '📎 ' : ''}${esc(txTitle(t))}</div>
          <div class="txsub">${esc([t.type === 'transfer' ? 'Transfer' : payById(t.paymentId)?.name, isRefund(t) ? 'İade' : '', instLabel(t), recurTag(t), personNames(t), t.note, t.bankNote].filter(Boolean).join(' · '))}</div>
        </div>
        <div class="txamt ${isRefund(t) ? 'iade' : t.type}">${t.type === 'transfer' ? '⇄ ' : isRefund(t) ? '↩︎ +' : signed(t) < 0 ? '−' : '+'}${money(Math.abs(t.amount))}</div>
      </button>`).join('')}`).join('');

  const filtered = S.filter.q || filterPills().length;
  return `
    ${S.filter.accountId && !isExt(S.filter.accountId) ? accountFlowHtml(list, S.filter.accountId) : totalsHtml(list)}
    <p class="muted count">${list.length} Kayıt${filtered ? ' · Filtreli' : ''}</p>

    ${days || `<p class="empty">${filtered ? 'Filtreye uyan kayıt yok.' : 'Bu ay kayıt yok.'}</p>`}
    ${list.length ? `<button class="ghost wide" data-act="exportList">Excel'e Aktar</button>` : ''}`;
}

function viewList() {
  const pills = filterPills();
  return `<section>
    ${S.filter.allMonths ? `<div class="monthnav"><span></span><strong>Tüm Aylar</strong><span></span></div>` : monthNav()}
    <div class="searchrow">
      <input id="fq" type="search" placeholder="Ara" value="${esc(S.filter.q)}" autocomplete="off">
      <button class="ghost" data-act="filterOpen">Filtre${pills.length ? ` <span class="cnt">${pills.length}</span>` : ''}</button>
    </div>
    ${pills.length ? `<div class="selected">${pills.map(([k, l]) => `<button class="pill" data-act="filterClear" data-k="${k}">${esc(l)} ✕</button>`).join('')}</div>` : ''}
    <div id="listbody">${listBody()}</div>
  </section>`;
}

// ---------------------------------------------------------------------
// 6) RAPOR EKRANI
//  Not: Birden fazla kategorisi olan bir kayıt, tutarlarda İLK seçilen kategoriye sayılır
//  (aksi halde toplamlar şişer). Diğer kategoriler "etiket" gibi davranır.
// ---------------------------------------------------------------------
function groupSum(list, keyFn) {
  const m = new Map();
  list.forEach(t => { const k = keyFn(t); m.set(k, (m.get(k) || 0) + t.amount); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
// Bir kaydın tutarını birden fazla gruba paylaştırarak toplar (kişi özeti için)
function splitSum(list, sharesFn) {
  const m = new Map();
  list.forEach(t => sharesFn(t).forEach(([k, v]) => m.set(k, (m.get(k) || 0) + v)));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
// Grup başlığı ve sağında toplamı
const sumHead = (title, rows) => `<h3 class="hrow">${title}<b class="htot">${money(rows.reduce((a, r) => a + r[1], 0))}</b></h3>`;
function bars(rows, cls, drill) {
  const max = Math.max(...rows.map(r => r[1]), 1);
  return rows.map(([label, v, key]) => `
    <div class="bar ${drill ? 'tap' : ''}" ${drill ? `data-act="drill" data-f="${esc(JSON.stringify(drill(key)))}"` : ''}><div class="barlabel"><span>${esc(label)}</span><b>${money(v)}</b></div>
    <div class="bartrack"><div class="barfill ${cls}" style="width:${(v / max * 100).toFixed(1)}%"></div></div></div>`).join('');
}

function viewReport() {
  const list = txOfMonth(S.month);
  const gider = list.filter(t => t.type === 'gider');
  const tot = totals(list);
  // Gruplar kimlikle toplanır, adla gösterilir: çubuğa dokununca o seçimle filtreli hareketler açılır
  const named = (rows, nameFn) => rows.map(([id, v]) => [nameFn(id), v, id]);
  const catName = (id) => id === 'none' ? 'Kategorisiz' : catById(id)?.name || '?';
  const perName = (id) => id === 'none' ? 'Ortak' : personById(id)?.name || '?';
  const byCat = named(splitSum(gider, partShares(id => id ? rootOf(id)?.id || id : 'none')), catName);
  const byPay = named(groupSum(gider, t => t.paymentId), id => payById(id)?.name || '?');
  const byPerson = named(splitSum(gider, personIdShares), perName);
  const byPersonIn = named(splitSum(list.filter(t => t.type === 'gelir'), personIdShares), perName);

  // Son 6 ay gelir/gider
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(S.month, i - 5));
  const mt = months.map(m => ({ m, ...totals(txOfMonth(m)) }));
  const mmax = Math.max(...mt.map(x => Math.max(x.gelir, x.gider)), 1);
  const trend = mt.map(x => `
    <div class="col">
      <div class="colbars">
        <div class="cb gelir" style="height:${x.gelir / mmax * 100}%"></div>
        <div class="cb gider" style="height:${x.gider / mmax * 100}%"></div>
      </div>
      <small>${MONTHS[+x.m.slice(5) - 1].slice(0, 3)}</small>
    </div>`).join('');

  return `<section>
    ${monthNav()}
    ${totalsHtml(list)}
    <h3>Hesaplar</h3>
    ${worthHtml()}
    <div class="tree">${activePayments().filter(p => p.kind !== 'dis').map(p => `<div class="treeitem"><span>${esc(p.name)}<br><small class="muted">${KIND_LABEL[p.kind]}${p.noNet ? ' · Varlığa Dahil Değil' : ''}</small>${dueLine(p) ? '<br>' + dueLine(p) : ''}</span>${balanceHtml(p)}</div>`).join('')}</div>
    ${sumHead('Kategoriye Göre Gider', byCat)}
    ${byCat.length ? bars(byCat, 'gider', id => ({ type: 'gider', categoryId: id })) : '<p class="empty">Gider yok.</p>'}
    ${byPersonIn.length > 1 || byPersonIn.some(r => r[2] !== 'none') ? `${sumHead('Kişiye Göre Gelir', byPersonIn)}${bars(byPersonIn, 'gelir', id => ({ type: 'gelir', personId: id }))}` : ''}
    ${sumHead('Kişiye Göre Gider', byPerson)}
    ${byPerson.length ? bars(byPerson, 'person', id => ({ type: 'gider', personId: id })) : '<p class="empty">Gider yok.</p>'}
    ${sumHead('Ödeme Türüne Göre Gider', byPay)}
    ${byPay.length ? bars(byPay, 'pay', id => ({ type: 'gider', accountId: id })) : '<p class="empty">Gider yok.</p>'}
    <h3>Son 6 Ay <small><i class="dot gelir"></i>Gelir <i class="dot gider"></i>Gider</small></h3>
    <div class="trend">${trend}</div>
    <button class="primary" data-act="exportMonth">Bu Ayı Excel'e Aktar</button>
    <button class="ghost wide" data-act="exportAll">Tümünü Excel'e Aktar</button>
  </section>`;
}

// ---------------------------------------------------------------------
// 7) AYARLAR EKRANI
// ---------------------------------------------------------------------
function viewSettings() {
  const page = S.settingsPage;
  const back = (title) => `<div class="pagehead"><button data-act="setPage">‹ Ayarlar</button><h2>${title}</h2></div>`;
  const hidden = (x) => x.archived ? ' <small>· Gizli</small>' : '';

  // --- Kategoriler: ana kategoriler kapalı gelir, dokununca alt kategoriler açılır ---
  if (page === 'cats') {
    const type = S.settingsType;
    const tree = (parentId, depth) => childrenOf(parentId, type, true).map(c => {
      const kids = childrenOf(c.id, type, true).length;
      const open = S.catOpen.has(c.id);
      return `
      <div class="treeitem ${c.archived ? 'archived' : ''}" style="padding-left:${12 + depth * 18}px">
        <span ${kids ? `class="tog" data-act="catToggle" data-id="${c.id}"` : ''}>${kids ? `<i class="caret ${open ? 'open' : ''}">›</i>` : '<i class="caret"></i>'}${esc(c.name)}${hidden(c)}${kids && !open ? ` <small class="muted">${kids}</small>` : ''}</span>
        <span class="treebtns">
          <button data-act="catAdd" data-id="${c.id}" title="Alt Kategori Ekle">＋</button>
          <button data-act="catEdit" data-id="${c.id}" title="Düzenle">✎</button>
        </span>
      </div>${kids && open ? tree(c.id, depth + 1) : ''}`;
    }).join('');
    return `<section>
      ${back('Kategoriler')}
      <div class="seg small">
        <button class="${type === 'gider' ? 'on gider' : ''}" data-act="setType" data-v="gider">Gider</button>
        <button class="${type === 'gelir' ? 'on gelir' : ''}" data-act="setType" data-v="gelir">Gelir</button>
      </div>
      <div class="tree">${tree(null, 0)}</div>
      <button class="ghost wide" data-act="catAdd">＋ Kategori Ekle</button>
    </section>`;
  }

  if (page === 'pays') {
    const pays = [...S.payments].sort(byPayment).map(p => `
      <div class="treeitem ${p.archived ? 'archived' : ''}">
        <span>${esc(p.name)}${hidden(p)}<br><small class="muted">${KIND_LABEL[p.kind]}${p.noNet ? ' · Varlığa Dahil Değil' : ''} · ${balanceHtml(p)}</small>${dueLine(p) ? '<br>' + dueLine(p) : ''}</span>
        <span class="treebtns"><button data-act="payEdit" data-id="${p.id}">✎</button></span>
      </div>`).join('');
    return `<section>${back('Hesaplar')}
      <div class="tree">${pays}</div>
      <button class="ghost wide" data-act="payAdd">＋ Hesap Ekle</button></section>`;
  }

  if (page === 'persons') {
    const persons = [...S.persons].sort(byName).map(p => `
      <div class="treeitem ${p.archived ? 'archived' : ''}">
        <span>${esc(p.name)}${hidden(p)}</span>
        <span class="treebtns"><button data-act="personEdit" data-id="${p.id}">✎</button></span>
      </div>`).join('');
    return `<section>${back('Kişiler')}
      ${persons ? `<div class="tree">${persons}</div>` : ''}
      <button class="ghost wide" data-act="personAdd">＋ Kişi Ekle</button></section>`;
  }

  if (page === 'recur') return recurPage(back);
  if (page === 'data') {
    const last = S.meta.lastBackupAt ? new Date(S.meta.lastBackupAt).toLocaleString('tr-TR') : 'Hiç Alınmadı';
    return `<section>${back('Veri')}
      <p class="muted">${S.transactions.length} Kayıt · Son Yedek: ${last}</p>
      <button class="primary" data-act="exportAll">Excel'e Aktar</button>
      <button class="ghost wide" data-act="backup">Yedek Al</button>
      <label class="ghost wide filebtn">Yedekten Geri Yükle
        <input type="file" id="restoreFile" accept=".json,application/json" hidden></label></section>`;
  }

  // --- Menü ---
  const n = (type) => S.categories.filter(c => c.type === type && !c.archived).length;
  const row = (p, title, info) => `<button class="menurow" data-act="setPage" data-p="${p}"><span>${title}</span><small>${info}</small><i>›</i></button>`;
  const last = S.meta.lastBackupAt ? new Date(S.meta.lastBackupAt).toLocaleDateString('tr-TR') : 'Hiç Alınmadı';
  return `<section>
    <h2>Ayarlar</h2>
    <div class="menu">
      ${row('cats', 'Kategoriler', `${n('gider')} Gider · ${n('gelir')} Gelir`)}
      ${row('pays', 'Hesaplar', activePayments().length)}
      ${row('persons', 'Kişiler', activePersons().length || 'Yok')}
      ${recurList().length ? row('recur', 'Tekrarlayanlar', recurList().length) : ''}
      ${row('data', 'Veri', `Son Yedek: ${last}`)}
    </div>

    <h3>Ekstre</h3>
    ${stmtButton()}
  </section>`;
}

// Basit alttan açılan pencere
function openModal(html) {
  const m = $('#modal');
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }

function catEditForm(cat, parentId) {
  const type = cat ? cat.type : S.settingsType;
  const banned = cat ? [cat.id, ...descendantIds(cat.id)] : [];
  const opts = S.categories.filter(c => c.type === type && !banned.includes(c.id))
    .map(c => ({ id: c.id, path: catPath(c.id) }))
    .sort((a, b) => a.path.localeCompare(b.path, 'tr'));
  const current = cat ? cat.parentId : (parentId || null);
  const used = cat ? S.transactions.some(t => t.categoryIds.some(id => id === cat.id || descendantIds(cat.id).includes(id))) : false;
  openModal(`
    <h3>${cat ? 'Kategoriyi Düzenle' : 'Yeni Kategori'}</h3>
    <label>Ad <input id="mName" value="${esc(cat?.name || '')}"></label>
    <label>Üst Kategori
      <select id="mParent"><option value="">— Yok —</option>
        ${opts.map(o => `<option value="${o.id}" ${o.id === current ? 'selected' : ''}>${esc(o.path)}</option>`).join('')}
      </select></label>
    ${cat ? `<p class="muted">Ad değişince eski kayıtlar da yeni adla görünür.</p>` : ''}
    <button class="primary" data-act="catSave" data-id="${cat?.id || ''}">Kaydet</button>
    ${cat ? `<button class="ghost wide" data-act="catArchive" data-id="${cat.id}">${cat.archived ? 'Göster' : 'Gizle'}</button>
      ${!used && !descendantIds(cat.id).length ? `<button class="danger wide" data-act="catDelete" data-id="${cat.id}">Sil</button>` : ''}` : ''}
    <button class="ghost wide" data-act="close">Kapat</button>`);
  setTimeout(() => $('#mName')?.focus(), 50);
}

async function catSave(id) {
  const name = $('#mName').value.trim();
  if (!name) return toast('Ad gir');
  const parentId = $('#mParent').value || null;
  let cat = id ? catById(id) : null;
  if (cat) {
    Object.assign(cat, { name, parentId });
  } else {
    const siblings = childrenOf(parentId, S.settingsType, true);
    cat = { id: uid(), name, type: S.settingsType, parentId, order: siblings.length, archived: false };
    S.categories.push(cat);
  }
  if (parentId) cat.type = catById(parentId).type;
  await DB.put('categories', cat);
  closeModal(); render();
}

function personEditForm(p) {
  const used = p && S.transactions.some(t => (t.personIds || []).includes(p.id));
  openModal(`
    <h3>${p ? 'Kişiyi Düzenle' : 'Yeni Kişi'}</h3>
    <label>Ad <input id="mName" value="${esc(p?.name || '')}"></label>
    <button class="primary" data-act="personSave" data-id="${p?.id || ''}">Kaydet</button>
    ${p ? `<button class="ghost wide" data-act="personArchive" data-id="${p.id}">${p.archived ? 'Göster' : 'Gizle'}</button>
      ${!used ? `<button class="danger wide" data-act="personDelete" data-id="${p.id}">Sil</button>` : ''}` : ''}
    <button class="ghost wide" data-act="close">Kapat</button>`);
  setTimeout(() => $('#mName')?.focus(), 50);
}

async function personSave(id) {
  const name = $('#mName').value.trim();
  if (!name) return toast('Ad gir');
  let p = id ? personById(id) : null;
  if (p) p.name = name;
  else { p = { id: uid(), name, order: S.persons.length, archived: false }; S.persons.push(p); }
  await DB.put('persons', p);
  closeModal(); render();
}

function payEditForm(p) {
  const used = p && S.transactions.some(t => t.paymentId === p.id || t.toId === p.id);
  const kind = p?.kind || 'banka';
  const opening = p ? (kind === 'kart' ? -p.opening : p.opening) : 0;
  openModal(`
    <h3>${p ? 'Hesabı Düzenle' : 'Yeni Hesap'}</h3>
    <label>Ad <input id="mName" value="${esc(p?.name || '')}"></label>
    <label>Tür <select id="mKind">${Object.entries(KIND_LABEL).map(([k, v]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
 ${kind === 'dis' ? '' : `<label>Kartın Son 4 Hanesi
      <input id="mCards" inputmode="decimal" value="${esc((p?.cardLast4 || []).join(', '))}" placeholder="1234, 5678"></label>
    <div id="mCardBox" ${kind === 'kart' ? '' : 'hidden'}>
      <div class="row2">
        <label>Hesap Kesim Günü <input id="mCut" inputmode="numeric" value="${p?.cutDay || ''}" placeholder="1–31"></label>
        <label>Son Ödeme Günü <input id="mDue" inputmode="numeric" value="${p?.dueDay || ''}" placeholder="1–31"></label>
      </div>
    </div>
    <label class="check"><input type="checkbox" id="mNoNet" ${p?.noNet ? 'checked' : ''}> Varlığa Dahil Etme</label>
    <label>Başlangıç Bakiyesi <input id="mOpening" inputmode="decimal" value="${opening ? amountText(opening) : ''}" placeholder="0,00"></label>
    ${p ? `<button class="ghost wide" data-act="balFix" data-id="${p.id}">Bakiyeyi Eşitle</button>` : ''}`}
    <button class="primary" data-act="paySave" data-id="${p?.id || ''}">Kaydet</button>
    ${p ? `<button class="ghost wide" data-act="payArchive" data-id="${p.id}">${p.archived ? 'Göster' : 'Gizle'}</button>
      ${!used ? `<button class="danger wide" data-act="payDelete" data-id="${p.id}">Sil</button>` : ''}` : ''}
    <button class="ghost wide" data-act="close">Kapat</button>`);
  setTimeout(() => $('#mName')?.focus(), 50);
}

function balFixForm(p) {
  const card = p.kind === 'kart';
  const now = balanceOf(p.id);
  openModal(`
    <h3>${esc(p.name)} · Bakiyeyi Eşitle</h3>
    <p class="muted">Uygulamada: ${card ? `Borç ${money(Math.max(0, -now))}` : money(now)}</p>
    <label>${card ? 'Gerçek Borç' : 'Gerçek Bakiye'} <input id="bfAmount" inputmode="decimal" placeholder="0,00"></label>
    ${!card ? `<label class="check"><input type="checkbox" id="bfNeg"> Eksi Bakiye</label>` : ''}
    <label>Tarih <input id="bfDate" type="date" value="${todayISO()}"></label>
    <button class="primary" data-act="balFixSave" data-id="${p.id}">Eşitle</button>
    <button class="ghost wide" data-act="close">Kapat</button>`);
  setTimeout(() => $('#bfAmount')?.focus(), 50);
}

async function balFixSave(id) {
  const p = payById(id);
  const raw = parseAmount($('#bfAmount').value);
  if (isNaN(raw)) return toast('Tutar gir');
  const target = p.kind === 'kart' ? -Math.abs(raw) : ($('#bfNeg')?.checked ? -Math.abs(raw) : raw);
  const diff = await setBalanceAt(id, target, $('#bfDate').value || todayISO());
  closeModal(); render();
  toast(diff ? `Eşitlendi · Fark ${money(Math.abs(diff))}` : 'Bakiye zaten tutuyor', 2500);
}

async function paySave(id) {
  const name = $('#mName').value.trim();
  if (!name) return toast('Ad gir');
  const kind = $('#mKind').value;
  const raw = parseAmount($('#mOpening')?.value) || 0;
  const opening = kind === 'dis' ? 0 : kind === 'kart' ? -Math.abs(raw) : raw; // kart borcu eksi tutulur
  let p = id ? payById(id) : null;
  const cardLast4 = [...new Set(($('#mCards')?.value.match(/\d{4}/g) || []))]; // fiş okuturken kartı tanımak için
  const day = (sel) => { const n = parseInt($(sel)?.value, 10); return kind === 'kart' && n >= 1 && n <= 31 ? n : null; };
  const cutDay = day('#mCut'), dueDay = day('#mDue');
  const noNet = kind !== 'dis' && !!$('#mNoNet')?.checked;
  if (p) Object.assign(p, { name, kind, opening, cardLast4, cutDay, dueDay, noNet });
  else { p = { id: uid(), name, kind, opening, cardLast4, cutDay, dueDay, noNet, order: S.payments.length, archived: false }; S.payments.push(p); }
  await DB.put('payments', p);
  closeModal(); render();
}

// ---------------------------------------------------------------------
// 8) EXCEL / YEDEK DIŞA AKTARMA
// ---------------------------------------------------------------------
let _xlsxLoading = null;
function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  return _xlsxLoading ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/xlsx.full.min.js';
    s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

// iPhone'da paylaşım menüsünü açar: AirDrop, Mail, WhatsApp, "Dosyalar'a kaydet" vb.
async function shareFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}

function sheetFrom(rows, widths, moneyCols = [], dateCols = []) {
  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
  const range = XLSX.utils.decode_range(ws['!ref']);
  for (let r = 1; r <= range.e.r; r++) {
    moneyCols.forEach(c => { const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (cell && cell.t === 'n') cell.z = '#,##0.00'; });
    dateCols.forEach(c => { const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (cell) cell.z = 'dd.mm.yyyy'; });
  }
  ws['!cols'] = widths.map(w => ({ wch: w }));
  ws['!autofilter'] = { ref: ws['!ref'] };
  return ws;
}

function buildWorkbook(list) {
  const wb = XLSX.utils.book_new();
  const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));

  // 1) İşlemler — her satır bir kalem (bölünmemiş kayıt tek satır). Tutar sütunları toplanabilir.
  const head = ['Tarih', 'Ay', 'Tür', 'Tutar', 'İşaretli Tutar', 'Hesap / Ödeme Türü', 'Hedef Hesap', 'Ana Kategori', 'Kategori',
    'Kişiler', 'Notum', 'Ekstre Açıklaması', 'Durum', 'Fişten Okundu', 'Kalem', 'Kayıt Tutarı'];
  const rows = [head, ...sorted.flatMap(t => {
    const ps = t.type === 'transfer' ? [{ amount: t.amount, categoryId: null, personIds: [] }] : parts(t);
    return ps.map((p, i) => [new Date(t.date + 'T12:00:00'), t.date.slice(0, 7), TYPE_LABEL[t.type],
      // Transferin işaretli tutarı 0: gelir/gider toplamını değiştirmez
      p.amount, t.type === 'transfer' ? 0 : t.type === 'gider' ? -p.amount : p.amount,
      payById(t.paymentId)?.name || '', payById(t.toId)?.name || '',
      p.categoryId ? rootOf(p.categoryId)?.name || '' : '', p.categoryId ? catPath(p.categoryId) : '',
      (p.personIds || []).map(id => personById(id)?.name || '?').join(', '), t.note || '', t.bankNote || '', [statusOf(t), instLabel(t), recurTag(t)].filter(Boolean).join(' · '),
      t.fromReceipt ? 'Evet' : '', ps.length > 1 ? `${i + 1}/${ps.length}` : '', t.amount]);
  })];
  XLSX.utils.book_append_sheet(wb, sheetFrom(rows, [11, 9, 9, 12, 13, 22, 22, 16, 30, 18, 30, 30, 20, 13, 7, 12], [3, 4, 15], [0]), 'İşlemler');

  // 2) Aylık özet
  const months = [...new Set(sorted.map(t => t.date.slice(0, 7)))].sort();
  const mrows = [['Ay', 'Gelir', 'Gider', 'Net'],
    ...months.map(m => { const x = totals(sorted.filter(t => t.date.startsWith(m))); return [monthLabel(m), x.gelir, x.gider, x.net]; })];
  XLSX.utils.book_append_sheet(wb, sheetFrom(mrows, [16, 14, 14, 14], [1, 2, 3]), 'Aylık Özet');

  // 3) Kategori × Ay gider tablosu (grafik çizmek için hazır)
  // sharesFn: bir kaydı [[grup, tutar], ...] olarak döndürür (çoğu özet için tek grup, kişilerde bölünmüş)
  const pivot = (keyFn, title, sharesFn = (t) => [[keyFn(t), t.amount]]) => {
    const gider = sorted.filter(t => t.type === 'gider');
    const keys = splitSum(gider, sharesFn).map(x => x[0]);
    const sumFor = (m, k) => gider.filter(t => t.date.startsWith(m))
      .reduce((s, t) => s + sharesFn(t).filter(([kk]) => kk === k).reduce((a, [, v]) => a + v, 0), 0);
    const prow = [[title, ...months.map(monthLabel), 'Toplam'],
      ...keys.map(k => {
        const vals = months.map(m => Math.round(sumFor(m, k) * 100) / 100);
        return [k, ...vals, vals.reduce((a, b) => a + b, 0)];
      })];
    return sheetFrom(prow, [30, ...months.map(() => 14), 14], Array.from({ length: months.length + 1 }, (_, i) => i + 1));
  };
  XLSX.utils.book_append_sheet(wb, pivot(null, 'Ana Kategori', partShares(rootName)), 'Kategori Özeti');
  XLSX.utils.book_append_sheet(wb, pivot(null, 'Kategori', partShares(pathName)), 'Alt Kategori Özeti');
  XLSX.utils.book_append_sheet(wb, pivot(null, 'Kişi', personShares), 'Kişi Özeti');
  XLSX.utils.book_append_sheet(wb, pivot(t => payById(t.paymentId)?.name || '?', 'Ödeme Türü'), 'Ödeme Türü Özeti');

  // Bütçe: ay × kategori (bütçe varsa)
  if (hasBudget()) XLSX.utils.book_append_sheet(wb, sheetFrom(budgetSheetRows(months), [16, 8, 30, 14, 14, 14], [3, 4, 5]), 'Bütçe');

  // Hesap bakiyeleri (tüm kayıtlara göre, bugün itibarıyla)
  const hrows = [['Hesap', 'Tür', 'Başlangıç Bakiyesi', 'Güncel Bakiye', 'Açıklama'],
    ...S.payments.map(p => { const b = balanceOf(p.id);
      if (p.kind === 'dis') return [p.name, KIND_LABEL[p.kind], '', '', 'Bakiyesi Tutulmaz'];
      return [p.name, KIND_LABEL[p.kind], p.opening || 0, b, [p.kind === 'kart' && b < 0 ? 'Borç' : '', p.noNet ? 'Varlığa Dahil Değil' : ''].filter(Boolean).join(' · ')];
    })];
  const w = worth();
  hrows.push([], ['Varlık', '', '', w.asset, ''], ['Borç', '', '', w.debt, ''], ['Net Varlık', '', '', w.net, '']);
  if (w.other) hrows.push(['Varlığa Dahil Değil', '', '', w.other, '']);
  XLSX.utils.book_append_sheet(wb, sheetFrom(hrows, [26, 14, 18, 16, 22], [2, 3]), 'Hesaplar');
  return wb;
}

async function exportExcel(list, name) {
  if (!list.length) return toast('Aktarılacak kayıt yok');
  if (!window.XLSX) { toast('Hazırlanıyor, tekrar dokun'); loadXLSX(); return; }
  const wb = buildWorkbook(list);
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await shareFile(blob, `cuzdan-${name}.xlsx`);
}

async function backup() {
  const data = {
    app: 'cuzdan', version: 1, exportedAt: new Date().toISOString(),
    transactions: S.transactions, categories: S.categories, payments: S.payments, persons: S.persons, meta: S.meta,
    photos: await photosForBackup(), // fiş fotoğrafları (photos.js)
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const ok = await shareFile(blob, `cuzdan-yedek-${todayISO()}.json`);
  if (ok) { S.meta.lastBackupAt = new Date().toISOString(); await saveMeta(); render(); }
}

async function restore(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'cuzdan' || !Array.isArray(data.transactions)) throw new Error('format');
    if (!confirm(`${data.transactions.length} kayıt içeren yedek yüklenecek.\nTelefondaki mevcut verilerin YERİNE geçecek. Devam?`)) return;
    await DB.replaceAll('transactions', data.transactions);
    await DB.replaceAll('categories', data.categories || []);
    await DB.replaceAll('payments', data.payments || []);
    await DB.replaceAll('persons', data.persons || []);
    await DB.replaceAll('photos', await photosFromBackup(data.photos || []));
    await DB.replaceAll('meta', [{ id: 'meta', ...(data.meta || {}) }]);
    await loadAll();
    S.draft = null;
    toast('Yedek yüklendi');
    render();
  } catch (e) {
    alert('Bu dosya okunamadı. Cüzdan yedek dosyası (.json) seçtiğinden emin ol.');
  }
}

// ---------------------------------------------------------------------
// OLAYLAR (tüm tıklamalar tek yerden yönetilir)
// ---------------------------------------------------------------------
const actions = {
  refund: () => { readDraftInputs(); S.draft.refund = !S.draft.refund; render(); },
  type: (el) => { readDraftInputs(); S.draft.type = el.dataset.v; S.draft.categoryIds = []; S.draft.splits = null; render(); },
  splitOn: () => {
    readDraftInputs(); const d = S.draft;
    d.splits = [{ amount: '', categoryId: d.categoryIds[0] || '', personId: d.personIds[0] || '' }, { amount: '', categoryId: '', personId: '' }];
    render(); setTimeout(() => $('input.splitamt')?.focus(), 50);
  },
  splitOff: () => {
    readDraftInputs(); const d = S.draft;
    d.categoryIds = d.splits[0]?.categoryId ? [d.splits[0].categoryId] : [];
    d.personIds = [...new Set(d.splits.map(l => l.personId).filter(Boolean))];
    d.splits = null; render();
  },
  splitAdd: () => { readDraftInputs(); S.draft.splits.push({ amount: '', categoryId: '', personId: '' }); render(); },
  splitDel: (el) => {
    readDraftInputs(); const d = S.draft;
    d.splits.splice(+el.dataset.i, 1);
    if (d.splits.length < 2) return actions.splitOff();
    render();
  },
  pay: (el) => { readDraftInputs(); S.draft.paymentId = el.dataset.id; if (S.draft.toId === el.dataset.id) S.draft.toId = null; render(); },
  payTo: (el) => { readDraftInputs(); S.draft.toId = el.dataset.id; render(); },
  filterOpen: () => filterForm(),
  // Rapordaki çubuğa dokununca: bu ayın hareketleri o seçimle filtreli açılır
  drill: (el) => {
    S.filter = { q: '', type: '', accountId: '', categoryId: '', personId: '', status: '', allMonths: false, ...JSON.parse(el.dataset.f) };
    go('list');
  },
  filterApply: () => {
    Object.assign(S.filter, { type: $('#fType').value, accountId: $('#fAcc').value, categoryId: $('#fCat').value,
      personId: $('#fPerson').value, status: $('#fStatus').value, allMonths: $('#fAll').checked });
    closeModal(); render();
  },
  filterReset: () => { S.filter = { q: S.filter.q, type: '', accountId: '', categoryId: '', personId: '', status: '', allMonths: false }; closeModal(); render(); },
  filterClear: (el) => { S.filter[el.dataset.k] = el.dataset.k === 'allMonths' ? false : ''; render(); },
  exportList: () => exportExcel(filteredList(), S.filter.allMonths ? `liste-${todayISO()}` : `liste-${S.month}`),
  person: (el) => {
    readDraftInputs();
    const ids = S.draft.personIds, id = el.dataset.id;
    S.draft.personIds = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    render();
  },
  goPersons: () => { readDraftInputs(); S.settingsPage = 'persons'; go('settings'); },
  setPage: (el) => { S.settingsPage = el.dataset.p || null; go('settings'); },
  catToggle: (el) => { const id = el.dataset.id; S.catOpen.has(id) ? S.catOpen.delete(id) : S.catOpen.add(id); render(); },
  balFix: (el) => { readDraftInputs?.(); balFixForm(payById(el.dataset.id)); },
  balFixSave: (el) => balFixSave(el.dataset.id),
  save: () => saveDraft(),
  cancelEdit: () => { S.draft = newDraft(); go('list'); },
  delete: () => deleteTransaction(S.draft.id),
  edit: (el) => editTransaction(el.dataset.id),
  month: (el) => { S.month = shiftMonth(S.month, +el.dataset.d); render(); },
  goBackup: () => { S.settingsPage = 'data'; go('settings'); },
  setType: (el) => { S.settingsType = el.dataset.v; render(); },
  catAdd: (el) => catEditForm(null, el.dataset.id),
  catEdit: (el) => catEditForm(catById(el.dataset.id)),
  catSave: (el) => catSave(el.dataset.id),
  catArchive: async (el) => { const c = catById(el.dataset.id); c.archived = !c.archived; await DB.put('categories', c); closeModal(); render(); },
  catDelete: async (el) => { await DB.del('categories', el.dataset.id); S.categories = S.categories.filter(c => c.id !== el.dataset.id); closeModal(); render(); },
  payAdd: () => payEditForm(null),
  payEdit: (el) => payEditForm(payById(el.dataset.id)),
  paySave: (el) => paySave(el.dataset.id),
  payArchive: async (el) => { const p = payById(el.dataset.id); p.archived = !p.archived; await DB.put('payments', p); closeModal(); render(); },
  payDelete: async (el) => { await DB.del('payments', el.dataset.id); S.payments = S.payments.filter(p => p.id !== el.dataset.id); closeModal(); render(); },
  personAdd: () => personEditForm(null),
  personEdit: (el) => personEditForm(personById(el.dataset.id)),
  personSave: (el) => personSave(el.dataset.id),
  personArchive: async (el) => { const p = personById(el.dataset.id); p.archived = !p.archived; await DB.put('persons', p); closeModal(); render(); },
  personDelete: async (el) => { await DB.del('persons', el.dataset.id); S.persons = S.persons.filter(p => p.id !== el.dataset.id); closeModal(); render(); },
  close: () => closeModal(),
  exportMonth: () => exportExcel(txOfMonth(S.month), S.month),
  exportAll: () => exportExcel(S.transactions, `tum-${todayISO()}`),
  backup: () => backup(),
};

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) {
    readDraftInputs();
    if (tab.dataset.tab === 'settings') S.settingsPage = null;
    if (tab.dataset.tab === 'budget' && S.budgetEdit) { S.budgetEdit = false; saveMeta(); }
    return go(tab.dataset.tab);
  }
  if (e.target.id === 'modal') return closeModal();
  const el = e.target.closest('[data-act]');
  if (el && el.tagName === 'A') e.preventDefault();
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el);
});
document.addEventListener('change', (e) => {
  const el = e.target, d = S.draft;
  if (el.id === 'mKind') $('#mCardBox')?.toggleAttribute('hidden', el.value !== 'kart');
  // Tarih değişince "her ayın X. günü" yazısı seçilen tarihe göre güncellenir
  if (el.id === 'date' && d) { d.date = el.value; const r = $('#recurDay'); if (r) r.textContent = recurDayText(el.value, d.period); }
  if (el.id === 'period') { d.period = el.value; $('#recurDay').textContent = recurDayText(d.date, d.period); }
  if (el.id === 'instN') { readDraftInputs(); d.instN = +el.value; render(); }
  if (el.id === 'cat') d.categoryIds = el.value ? [el.value] : [];
  if (el.classList.contains('splitcat')) d.splits[+el.dataset.i].categoryId = el.value;
  if (el.classList.contains('splitper')) d.splits[+el.dataset.i].personId = el.value;
  if (e.target.id === 'restoreFile' && e.target.files[0]) restore(e.target.files[0]);
});
// Arama kutusu: yazdıkça sadece liste yenilenir (klavye kapanmasın diye)
document.addEventListener('input', (e) => {
  if (S.draft?.splits && (e.target.id === 'amount' || e.target.classList.contains('splitamt'))) {
    readDraftInputs();
    const rest = splitRest(S.draft), out = $('#splitRest');
    if (out) { out.textContent = amountText(rest); out.classList.toggle('bad', rest < 0); }
  }
  if (e.target.id === 'fq') { S.filter.q = e.target.value; $('#listbody').innerHTML = listBody(); hydratePhotos(); }
});
// Tutar kutusundan çıkınca binlik ayraçla yaz: 1738,85 → 1.738,85
document.addEventListener('focusout', (e) => {
  if (e.target.id !== 'amount') return;
  const n = parseAmount(e.target.value);
  if (!isNaN(n)) { e.target.value = amountText(n); if (S.draft) S.draft.amount = e.target.value; }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && S.tab === 'add' && ['amount', 'note', 'bankNote'].includes(e.target.id)) { e.preventDefault(); saveDraft(); }
});

// ---------------------------------------------------------------------
// BAŞLANGIÇ
// ---------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async function init() {
  await openDB();
  await loadAll();
  if (!S.categories.length && !S.payments.length) { await seedDefaults(); await loadAll(); }
  // Hazır "Hesap Dışı" hesabı (yoksa eklenir; ilk kurulumda da)
  if (!S.payments.some(p => p.kind === 'dis')) {
    S.payments.push({ id: uid(), name: 'Hesap Dışı', kind: 'dis', opening: 0, cardLast4: [], order: 999, archived: false });
  }
  await DB.putMany('payments', S.payments); // eski sürümden gelen hesaplara eklenen 'tür' bilgisini kaydet
  cleanupPhotos(); // hiçbir kayda bağlı olmayan fotoğrafları sil (photos.js)
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadSW = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    });
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadSW || reloaded) return;
      if (S.draft?.amount || S.draft?.id || !$('#modal').classList.contains('hidden')) return; // yarım işi bozma
      reloaded = true;
      sessionStorage.setItem('cuzdanUpdated', '1');
      location.reload();
    });
    if (sessionStorage.getItem('cuzdanUpdated')) { sessionStorage.removeItem('cuzdanUpdated'); setTimeout(() => toast('Yeni Sürüm Yüklendi'), 300); }
  }
});
