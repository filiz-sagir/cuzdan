// =====================================================================
// TEKRARLAYAN KAYITLAR ve TAKSİT
//
// Ekle ekranındaki ↻ butonu: Tek Sefer · Tekrarla · Taksit
//  - Taksit (sadece kredi kartı gideri): toplam tutar taksit sayısına bölünür,
//    her ay için ayrı kayıt açılır. Kayıtta t.inst = {g, no, of, total}.
//    İleri tarihli taksitler bakiyeye günü gelince yansır (balanceOf bugüne kadar sayar).
//  - Tekrarla (Her Hafta / Her Ay / Her Yıl): kayıt bir kez girilir; S.meta.recurring'e
//    şablon olarak saklanır: {id, period, day, next, tpl}. Sonraki tarih kaydın tarihinden
//    hesaplanır. Zamanı gelince Ekle ekranının üstünde sorulur, kendiliğinden kayıt açılmaz.
// =====================================================================
'use strict';

const recurList = () => (S.meta.recurring ||= []);
const daysInMonth = (y, m) => new Date(y, m, 0).getDate(); // m: 1–12

// iso tarihine n ay ekle; gün o ayda yoksa ayın son günü (31 → 30/28)
function addMonths(iso, n, day = +iso.slice(8, 10)) {
  let y = +iso.slice(0, 4), m = +iso.slice(5, 7) + n;
  y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1;
  const d = Math.min(day, daysInMonth(y, m));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const fmtDM = (iso) => iso.split('-').reverse().slice(0, 2).join('.');
const instLabel = (t) => t.inst ? `Taksit ${t.inst.no}/${t.inst.of}` : '';

// Periyot: hafta → 7 gün sonra; ay → ayın aynı günü; yıl → aynı gün ve ay
const PERIODS = { hafta: 'Her Hafta', ay: 'Her Ay', yil: 'Her Yıl' };
const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const weekday = (iso) => WEEKDAYS[new Date(iso + 'T12:00:00').getDay()];
const fmtLong = (iso) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`;
function nextAfter(iso, period = 'ay', day = +iso.slice(8, 10)) {
  if (period === 'hafta') { const t = new Date(iso + 'T12:00:00'); t.setDate(t.getDate() + 7); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; }
  return addMonths(iso, period === 'yil' ? 12 : 1, day);
}
const periodOf = (r) => r.period || 'ay';
// "Her Hafta · Salı", "Her Ay · 2. Gün", "Her Yıl · 2 Aralık"
function periodLabel(r) {
  const p = periodOf(r);
  return `${PERIODS[p]} · ${p === 'hafta' ? weekday(r.next) : p === 'yil' ? fmtLong(r.next) : r.day + '. Gün'}`;
}
// Kayıt girildiği andaki periyodu taşır; periyot sonradan değişse de eski kayıtlar değişmez
const recurTag = (t) => !t.recurId ? '' : PERIODS[t.recurPeriod] || (recurById(t.recurId) ? PERIODS[periodOf(recurById(t.recurId))] : 'Tekrar');
const recurDayText = (iso, period) => { const n = nextAfter(iso || todayISO(), period); return `Sonraki ${fmtLong(n)} ${weekday(n)}`; };
// Ekle formunda ↻ ile açılan satır
function canInstall(d) { return d.type === 'gider' && !d.refund && !d.splits && payById(d.paymentId)?.kind === 'kart'; }
function repeatRow(d) {
  if (d.id || !d.repeatOpen) return '';
  if (d.repeat === 'taksit' && !canInstall(d)) d.repeat = null;
  const chip = (v, label) => `<button class="chip ${(d.repeat || null) === v ? 'on' : ''}" data-act="repeat" data-v="${v || ''}">${label}</button>`;
  const total = Math.abs(parseAmount(d.amount) || 0);
  const n = d.instN || 3;
  return `<div class="repeatrow">
    <div class="chips">${chip(null, 'Tek Sefer')}${chip('tekrar', 'Tekrarla')}${canInstall(d) ? chip('taksit', 'Taksit') : ''}</div>
    ${d.repeat === 'taksit' ? `<div class="instline">
      <select id="instN" class="sel">${Array.from({ length: 35 }, (_, i) => i + 2).map(k => `<option ${k === n ? 'selected' : ''}>${k}</option>`).join('')}</select>
      <span class="muted">Taksit${total ? ` · Aylık ${money(Math.round(total / n * 100) / 100)}` : ''}</span></div>` : ''}
    ${d.repeat === 'tekrar' ? `<div class="instline">
      <select id="period" class="sel">${Object.entries(PERIODS).map(([k, v]) => `<option value="${k}" ${k === (d.period || 'ay') ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <span id="recurDay" class="muted">${recurDayText(d.date, d.period)}</span></div>` : ''}
  </div>`;
}

// Güncelleme ekranında: kayıt tekrarlıysa ya da taksitse tek satır bilgi
function editInfoLine(d) {
  const t = d.id && S.transactions.find(x => x.id === d.id);
  if (!t) return '';
  if (t.inst) return `<p class="infoline">Taksit ${t.inst.no}/${t.inst.of} · Toplam ${money(t.inst.total)}</p>`;
  if (!t.recurId) return '';
  const r = recurById(t.recurId);
  if (!r) return `<p class="infoline">↻ Tekrar Bitti</p>`;
  return `<button class="infoline link" data-act="recurEdit" data-id="${r.id}">↻ ${periodLabel(r)} · Sonraki ${fmtDM(r.next)} <i>›</i></button>`;
}

// Kaydet: taksitli ya da her ay tekrarlanan kayıt. t: saveDraft'ın hazırladığı kayıt.
async function saveRepeat(d, t) {
  if (d.repeat === 'taksit' && canInstall(d)) {
    const n = Math.max(2, d.instN || 3);
    const per = Math.floor(t.amount / n * 100) / 100;
    const first = Math.round((t.amount - per * (n - 1)) * 100) / 100; // kuruş farkı ilk taksitte
    const g = uid();
    const list = Array.from({ length: n }, (_, i) => ({
      ...t, id: i ? uid() : t.id, date: addMonths(t.date, i), amount: i ? per : first,
      inst: { g, no: i + 1, of: n, total: t.amount },
    }));
    for (const x of list) { await DB.put('transactions', x); S.transactions.push(x); }
    return `${n} Taksit Kaydedildi: ${money(t.amount)}`;
  }
  const rid = d.repeat === 'tekrar' ? uid() : null;
  if (rid) Object.assign(t, { recurId: rid, recurPeriod: d.period || 'ay' });
  await DB.put('transactions', t);
  S.transactions.push(t);
  if (rid) {
    const { id, date, createdAt, updatedAt, stmt, source, photoIds, fromReceipt, recurId, recurPeriod, ...tpl } = t;
    const day = +t.date.slice(8, 10);
    const period = d.period || 'ay';
    recurList().push({ id: rid, period, day, next: nextAfter(t.date, period, day), tpl });
    return `Kaydedildi · ${PERIODS[period]}`;
  }
  return null;
}

// Zamanı gelen tekrarlar (Ekle ekranının üstü)
const recurTitle = (r) => r.tpl.note || txTitle(r.tpl);
function recurWarnings() {
  const today = todayISO();
  return recurList().filter(r => r.next <= today).map(r => {
    const when = r.next === today ? 'Bugün' : `${fmtDM(r.next)} · Gecikti`;
    return `<div class="warn cardwarn recur" data-act="recurInfo" data-id="${r.id}">
      <span><b>${esc(recurTitle(r))}</b><br>${money(Math.abs(r.tpl.amount))} · ${when}</span>
      <button class="warnact" data-act="recurSave" data-id="${r.id}">Kaydet</button></div>`;
  }).join('');
}

// Şablondan kayıt aç; tutar değiştiyse kalemler orantılı ölçeklenir
async function recurCommit(r, amount = r.tpl.amount, date = r.next) {
  const t = { ...structuredClone(r.tpl), id: uid(), date, amount, photoIds: [], source: 'manuel',
    recurId: r.id, recurPeriod: periodOf(r), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  if (t.splits?.length && !near2(amount, r.tpl.amount)) {
    const k = amount / r.tpl.amount;
    let rest = amount;
    t.splits.forEach((s, i) => { s.amount = i < t.splits.length - 1 ? Math.round(s.amount * k * 100) / 100 : Math.round(rest * 100) / 100; rest -= s.amount; });
  }
  await DB.put('transactions', t);
  S.transactions.push(t);
  r.next = nextAfter(r.next, periodOf(r), r.day);
  await saveMeta();
  return t;
}
const near2 = (a, b) => Math.abs(a - b) < 0.005;
const recurById = (id) => recurList().find(r => r.id === id);

// Ayarlar › Tekrarlayanlar: Gider / Gelir / Transfer ayrı, her bölümde en yakın tarihli üstte.
// Başlıktaki toplam aylık karşılıktır (hafta ×52/12, yıl /12).
const MONTHLY = { hafta: 52 / 12, ay: 1, yil: 1 / 12 };
function recurPage(back) {
  const groups = [['gider', 'Gider'], ['gelir', 'Gelir'], ['transfer', 'Transfer']].map(([type, title]) => {
    const list = recurList().filter(r => r.tpl.type === type)
      .sort((a, b) => a.next.localeCompare(b.next) || recurTitle(a).localeCompare(recurTitle(b), 'tr'));
    if (!list.length) return '';
    const monthly = list.reduce((s, r) => s + Math.abs(r.tpl.amount) * MONTHLY[periodOf(r)], 0);
    return `<h3 class="hrow">${title}<b class="htot"><small class="muted">Aylık</small> ${money(monthly)}</b></h3>
      <div class="tree">${list.map(r => `
        <div class="treeitem tap" data-act="recurEdit" data-id="${r.id}">
          <span>${esc(recurTitle(r))}<br><small class="muted">${periodLabel(r)} · Sonraki ${fmtDM(r.next)}</small></span>
          <b class="${type}">${money(Math.abs(r.tpl.amount))}</b>
        </div>`).join('')}</div>`;
  }).join('');
  return `<section>${back('Tekrarlayanlar')}
    ${groups || '<p class="empty">Tekrarlayan kayıt yok.</p>'}</section>`;
}

Object.assign(actions, {
  repeatToggle: () => { readDraftInputs(); const d = S.draft; d.repeatOpen = !d.repeatOpen; if (!d.repeatOpen) d.repeat = null; render(); },
  repeat: (el) => { readDraftInputs(); S.draft.repeat = el.dataset.v || null; render(); },
  recurSave: async (el) => {
    const r = recurById(el.dataset.id);
    const t = await recurCommit(r);
    toast(`Kaydedildi: ${money(Math.abs(t.amount))}`);
    render();
  },
  recurInfo: (el) => {
    const r = recurById(el.dataset.id);
    openModal(`
      <h3>${esc(recurTitle(r))}</h3>
      <label>Tutar <input id="rAmount" inputmode="decimal" value="${amountText(Math.abs(r.tpl.amount))}"></label>
      <label>Tarih <input id="rDate" type="date" value="${r.next}"></label>
      <button class="primary" data-act="recurSaveForm" data-id="${r.id}">Kaydet</button>
      <button class="ghost wide" data-act="recurSkip" data-id="${r.id}">Bu Sefer Atla</button>
      <button class="ghost wide" data-act="close">Kapat</button>`);
  },
  recurSaveForm: async (el) => {
    const r = recurById(el.dataset.id);
    const raw = parseAmount($('#rAmount').value);
    if (!raw) return toast('Tutar gir');
    const amount = r.tpl.amount < 0 ? -Math.abs(raw) : Math.abs(raw);
    await recurCommit(r, amount, $('#rDate').value || r.next);
    closeModal(); toast(`Kaydedildi: ${money(Math.abs(amount))}`); render();
  },
  recurSkip: async (el) => {
    const r = recurById(el.dataset.id);
    r.next = nextAfter(r.next, periodOf(r), r.day);
    await saveMeta(); closeModal(); toast('Atlandı'); render();
  },
  recurEdit: (el) => {
    readDraftInputs(); // güncelleme ekranındaki yazılanlar kaybolmasın
    const r = recurById(el.dataset.id), t = r.tpl;
    const payOpts = (sel, skip) => activePayments().filter(p => p.id !== skip)
      .map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    openModal(`
      <h3>${esc(recurTitle(r))}</h3>
      <div class="row2">
        <label>Periyot <select id="rPeriod" class="sel">${Object.entries(PERIODS).map(([k, v]) => `<option value="${k}" ${k === periodOf(r) ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Sonraki <input id="rNext" type="date" value="${r.next}"></label>
      </div>
      <label>Tutar <input id="rAmount" inputmode="decimal" value="${amountText(Math.abs(t.amount))}"></label>
      ${t.type === 'transfer' ? `
        <label>Nereden <select id="rPay" class="sel">${payOpts(t.paymentId)}</select></label>
        <label>Nereye <select id="rTo" class="sel">${payOpts(t.toId)}</select></label>` : `
        <label>${t.type === 'gelir' ? 'Hangi Hesaba' : 'Ödeme Türü'} <select id="rPay" class="sel">${payOpts(t.paymentId)}</select></label>
        ${t.splits?.length ? `<p class="muted">Kategori: Kalemlere Bölünmüş</p>`
          : `<label>Kategori <select id="rCat" class="sel">${catOptions(t.type, t.categoryIds[0])}</select></label>`}`}
      <label>Notum <input id="rNote" value="${esc(t.note || '')}"></label>
      <p class="muted small">Değişiklik sonraki kayıtlara uygulanır; girilmiş kayıtlar değişmez.</p>
      <button class="primary" data-act="recurEditSave" data-id="${r.id}">Kaydet</button>
      <button class="danger wide" data-act="recurEnd" data-id="${r.id}">Tekrarı Bitir</button>
      <button class="ghost wide" data-act="close">Kapat</button>`);
  },
  recurEditSave: async (el) => {
    const r = recurById(el.dataset.id), t = r.tpl;
    const raw = parseAmount($('#rAmount').value);
    if (!raw) return toast('Tutar gir');
    if (t.type === 'transfer' && $('#rPay').value === $('#rTo').value) return toast('Nereye gideceğini seç');
    const amount = t.amount < 0 ? -Math.abs(raw) : Math.abs(raw);
    if (t.splits?.length && !near2(amount, t.amount)) {
      const k = amount / t.amount; let rest = amount;
      t.splits.forEach((s, i, a) => { s.amount = i < a.length - 1 ? Math.round(s.amount * k * 100) / 100 : Math.round(rest * 100) / 100; rest -= s.amount; });
    }
    t.amount = amount;
    t.paymentId = $('#rPay').value;
    if (t.type === 'transfer') t.toId = $('#rTo').value;
    if ($('#rCat')) t.categoryIds = $('#rCat').value ? [$('#rCat').value] : [];
    t.note = $('#rNote').value.trim();
    r.period = $('#rPeriod').value;
    // Sonraki tarih değiştiyse gün de ondan alınır (her ayın 5'i → sonraki 05.xx)
    const next = $('#rNext').value;
    if (next && next !== r.next) { r.next = next; r.day = +next.slice(8, 10); }
    await saveMeta(); closeModal(); render();
  },
  recurEnd: async (el) => {
    if (!confirm('Tekrar bitirilsin mi? Girilmiş kayıtlar kalır.')) return;
    S.meta.recurring = recurList().filter(r => r.id !== el.dataset.id);
    await saveMeta(); closeModal(); render();
  },
  // Taksitli kaydı silerken: sadece bu mu, hepsi mi
  instDelete: async (el) => {
    const t = S.transactions.find(x => x.id === S.draft.id);
    const ids = el.dataset.all ? S.transactions.filter(x => x.inst?.g === t.inst.g).map(x => x.id) : [t.id];
    for (const id of ids) await DB.del('transactions', id);
    S.transactions = S.transactions.filter(x => !ids.includes(x.id));
    closeModal(); S.draft = newDraft(); toast(ids.length > 1 ? `${ids.length} Taksit Silindi` : 'Silindi'); go('list');
  },
});
