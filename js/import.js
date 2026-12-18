// =====================================================================
//  import.js — Kredi kartı ekstresi yükleme ve eşleştirme
//
//  Akış:  PDF seç → telefonda metne çevir → banka okuyucusu satırları ayıklar
//         → mevcut kayıtlarla eşleştir → ONAY EKRANI → uygula
//
//  Hiçbir şey sen onaylamadan değişmez. Dosya hiçbir yere gönderilmez.
//  Yeni banka eklemek için: aşağıdaki PARSERS listesine bir okuyucu ekle.
// =====================================================================
'use strict';

const MATCH_DAYS = 3; // eşleşmede kabul edilen tarih farkı (gün)

// ---------------------------------------------------------------------
// PDF → satırlar (pdf.js kütüphanesi ile, tamamen telefonda)
// ---------------------------------------------------------------------
let _pdfjsLoading = null;
function loadPDFJS() {
  if (window.pdfjsLib) return Promise.resolve();
  return _pdfjsLoading ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/pdfjs/pdf.min.js';
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; res(); };
    s.onerror = rej;
    document.head.appendChild(s);
  });
}

// Sayfadaki metin parçalarını aynı yükseklikte olanları birleştirerek satırlara çevirir.
async function pdfLines(file) {
  await loadPDFJS();
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const lines = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { items } = await page.getTextContent();
    const rows = [];
    for (const it of items) {
      if (!it.str) continue;
      const x = it.transform[4], y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 3);
      if (!row) rows.push(row = { y, items: [] });
      row.items.push({ x, w: it.width, str: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      let line = '', end = null;
      for (const it of r.items) {
        if (end !== null && it.x - end > 1.5) line += ' '; // arada boşluk varsa ayır
        line += it.str;
        end = it.x + it.w;
      }
      line = line.replace(/\s+/g, ' ').trim();
      if (line) lines.push(line);
    }
  }
  return lines;
}

// ---------------------------------------------------------------------
// Banka okuyucuları
//  Her okuyucu, satırları şu biçimde döndürür:
//  { date:'2026-11-04', desc, amount (iade/ödeme eksi), kind:'harcama'|'iade'|'odeme'|'taksit',
//    installment:'5/6', total:15926, purchaseDate }
// ---------------------------------------------------------------------
const trNum = (s) => parseFloat(s.replace(/\./g, '').replace(',', '.'));
const trDate = (s) => { const [d, m, y] = s.split('/'); return `${y}-${m}-${d}`; };

const PARSERS = [
  {
    id: 'enpara',
    name: 'Enpara Kredi Kartı',
    payHint: /enpara/i,
    detect: (text) => /Enpara/i.test(text) && /Kredi Kart/i.test(text),
    parse(lines) {
      const text = lines.join('\n');
      const sd = text.match(/Ekstre tarihi\s*(\d{2}\/\d{2}\/\d{4})/i);
      const statementDate = sd ? trDate(sd[1]) : null;
      // 21/07/2026 IKEA KARTAL ISTANBUL TR (15.926,00 TL) 5/6 2.654,30 TL
      const re = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(?:(\d{1,2}\/\d{1,2})\s+)?(-\s*)?([\d.]+,\d{2})\s*TL$/;
      const out = [];
      for (const l of lines) {
        const m = l.match(re);
        if (!m) continue;
        let [, d, desc, inst, neg, amt] = m;
        let amount = trNum(amt) * (neg ? -1 : 1);
        let total = null;
        const tm = desc.match(/\(([\d.]+,\d{2}) TL\)/);
        if (tm) { total = trNum(tm[1]); desc = desc.replace(tm[0], ''); }
        desc = desc.replace(/\s+/g, ' ').trim();
        let kind = 'harcama';
        if (neg && /^Ödeme\b/i.test(desc)) kind = 'odeme';
        else if (neg) kind = 'iade';
        else if (inst) kind = 'taksit';
        const row = { date: trDate(d), desc, amount, kind };
        if (kind === 'taksit') {
          // Taksit bu ekstrede borçlandırılır: kaydın tarihi ekstre tarihi, alış tarihi ayrıca saklanır
          Object.assign(row, { installment: inst, total, purchaseDate: row.date, date: statementDate || row.date });
        }
        out.push(row);
      }
      // Ekstredeki kart numaralarının son 4 hanesi (ana kart + sanal kartlar): "5269 11** **** 1234"
      const cards = [...new Set([...text.matchAll(/\d{4}\s?\d{2}\*{2}\s?\*{4}\s?(\d{4})/g)].map(m => m[1]))];
      // Ekstre borcu: kart bakiyesini ekstreyle eşitlemek için
      const db = text.match(/Ekstre borcu\s*:?\s*(-?[\d.]+,\d{2})\s*TL/i);
      const debt = db ? parseAmount(db[1]) : null;
      return { statementDate, lines: out, cards, debt };
    },
  },
  {
    id: 'kuveyt',
    name: 'Kuveyt Türk Kredi Kartı',
    payHint: /kuveyt/i,
    detect: (text) => /Kuveyt T[üu]rk/i.test(text) && /KRED[İI] KARTI EKSTRES[İI]/i.test(text),
    parse(lines) {
      const text = lines.join('\n');
      const sd = text.match(/Hesap Kesim Tarihi[^\d]*(\d{2}\/\d{2}\/\d{4})/i);
      const statementDate = sd ? trDate(sd[1]) : null;
      // 06/09/2026 LEGOLAND Billund DNK 199.00 Danish Krone 1.507,59 TL 0.00
      // 01/09/2026 Kredi Kartı Borç Ödeme -15.683,00 TL 0.00   (sondaki sayı ALTINPUAN)
      const re = /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(-\s*)?([\d.]+,\d{2})\s*TL(?:\s+[\d.,]+)?$/;
      const out = [];
      for (const l of lines) {
        const m = l.match(re);
        if (!m) continue;
        let [, d, desc, neg, amt] = m;
        const amount = trNum(amt) * (neg ? -1 : 1);
        // Dövizli işlem: "199.00 Danish Krone" kısmı açıklamanın sonuna kısa not olarak kalır
        const fx = desc.match(/\s(\d+(?:\.\d+)?)\s+([A-Za-zÇĞİÖŞÜçğıöşü ]+)$/);
        if (fx && /krone|kron|euro|dolar|dollar|pound|sterlin|frank|franc|lira|yen|riyal|dirhem|ruble/i.test(fx[2])) {
          desc = desc.slice(0, fx.index) + (/t[üu]rk liras/i.test(fx[2]) ? '' : ` · ${fx[1]} ${fx[2].trim()}`);
        }
        desc = desc.replace(/TCKN:\s*\d+\s*/i, '').replace(/\s+/g, ' ').trim();
        let kind = 'harcama', inst = null, total = null;
        // Taksit (örnekte yoktu, olası yazımlar): "Taksit 3/6", "3/6 Taksit", "(3/6)"
        const tk = desc.match(/(?:Taksit\s*(\d{1,2})\s*\/\s*(\d{1,2}))|(?:\(?(\d{1,2})\s*\/\s*(\d{1,2})\)?\s*\.?\s*Taksit)/i);
        if (neg && /Borç Ödeme|^Ödeme\b/i.test(desc)) kind = 'odeme';
        else if (neg) kind = 'iade';
        else if (tk) { kind = 'taksit'; inst = `${tk[1] || tk[3]}/${tk[2] || tk[4]}`; }
        const row = { date: trDate(d), desc, amount, kind };
        if (kind === 'taksit') Object.assign(row, { installment: inst, total, purchaseDate: row.date, date: statementDate || row.date });
        out.push(row);
      }
      const cards = [...new Set([...text.matchAll(/\d{6}\*{6}(\d{4})/g)].map(m => m[1]))];
      const db = text.match(/Dönem Borcunuz[^\d-]*(-?[\d.]+,\d{2})\s*TL/i);
      const debt = db ? parseAmount(db[1]) : null;
      return { statementDate, lines: out, cards, debt };
    },
  },
];

// ---------------------------------------------------------------------
// Eşleştirme
// ---------------------------------------------------------------------
const dayDiff = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
const near = (a, b) => Math.abs(a - b) < 0.005;

function analyze(I) {
  const { parser, parsed, paymentId } = I;
  // Aynı ekstreyi tekrar yüklemeye karşı her satıra sabit bir anahtar ver
  const seen = {};
  const known = new Set(S.transactions.filter(t => t.stmt).map(t => t.stmt.key));
  const rows = parsed.lines.map(l => {
    const base = [parser.id, l.purchaseDate || l.date, l.desc, l.amount, l.installment || ''].join('|');
    seen[base] = (seen[base] || 0) + 1;
    const key = base + '|' + seen[base];
    return { ...l, key, already: known.has(key), matchId: null, cands: [] };
  });

  // Eşleşebilecek kayıtlar: bu ödeme türüne ait, elle girilmiş, henüz ekstreyle eşleşmemiş
  const pool = S.transactions.filter(t => !t.stmt && t.paymentId === paymentId);
  const sameAmount = (t, r) => r.amount < 0
    ? (t.type === 'gider' && near(t.amount, r.amount)) || (t.type === 'gelir' && near(t.amount, -r.amount))
    : t.type === 'gider' && near(t.amount, r.amount);

  const matchable = rows.filter(r => !r.already && (r.kind === 'harcama' || r.kind === 'iade' || r.kind === 'taksit'));
  // Kart borcu ödemeleri: bu karta yapılmış, eşleşmemiş transferlerle karşılaştırılır
  const transfers = S.transactions.filter(t => t.type === 'transfer' && t.toId === paymentId && !t.stmt);
  for (const r of matchable) {
    // Taksit: banka ekstre tarihine yazar; bizdeki taksit kaydı dönem içinde, aynı taksit numarasıyla eşleşir
    const instOk = (t) => r.kind === 'taksit' && t.inst && `${t.inst.no}/${t.inst.of}` === r.installment && t.date <= r.date && dayDiff(t.date, r.date) <= 45;
    r.cands = pool.filter(t => sameAmount(t, r) && (dayDiff(t.date, r.date) <= MATCH_DAYS || instOk(t)))
      .sort((a, b) => dayDiff(a.date, r.date) - dayDiff(b.date, r.date));
  }
  // Az adayı olan satırdan başla ki bir kayıt iki satıra verilmesin
  const used = new Set();
  [...matchable].sort((a, b) => a.cands.length - b.cands.length).forEach(r => {
    const c = r.cands.find(t => !used.has(t.id));
    if (c) { r.matchId = c.id; used.add(c.id); }
  });
  rows.filter(r => !r.already && r.kind === 'odeme').forEach(r => {
    r.cands = transfers.filter(t => near(t.amount, -r.amount) && dayDiff(t.date, r.date) <= MATCH_DAYS && !used.has(t.id))
      .sort((a, b) => dayDiff(a.date, r.date) - dayDiff(b.date, r.date));
    if (r.cands[0]) { r.matchId = r.cands[0].id; used.add(r.matchId); }
  });

  for (const r of rows) {
    // Taksit: alışverişin tamamını kendin girdiysen taksiti ayrıca ekleme (çift sayılmasın)
    if (r.kind === 'taksit' && !r.matchId && r.total) {
      r.fullMatch = pool.find(t => t.type === 'gider' && near(t.amount, r.total) && dayDiff(t.date, r.purchaseDate) <= MATCH_DAYS);
    }
    const rule = findRule(r.desc);
    r.catId = rule?.categoryIds[0] || '';
    r.rule = rule;
    r.selected = !r.already && !r.fullMatch;
  }

  // Sende var, ekstrede yok: ekstre döneminde bu karta girilmiş, eşleşmemiş kayıtlar
  const dates = rows.filter(r => r.kind === 'harcama').map(r => r.date).sort();
  const from = dates[0], to = parsed.statementDate || dates[dates.length - 1];
  I.orphans = from ? pool.filter(t => t.type !== 'transfer' && !used.has(t.id) && t.date >= from && t.date <= to && !rows.some(r => r.fullMatch?.id === t.id)) : [];
  I.rows = rows;
}

// Kart ödemelerinin varsayılan kaynağı: ilk banka hesabı
const defaultFrom = (cardId) => (activePayments().find(p => p.kind === 'banka' && p.id !== cardId)
  || activePayments().find(p => p.id !== cardId && p.kind !== 'dis'))?.id;

// ---------------------------------------------------------------------
// Başlat: dosya seçilince
// ---------------------------------------------------------------------
async function startImport(file) {
  toast('Ekstre okunuyor…');
  let lines;
  try { lines = await pdfLines(file); }
  catch (e) { alert('PDF okunamadı. Dosyanın bankadan indirilen ekstre olduğundan emin ol.'); return; }
  const text = lines.join('\n');
  const parser = PARSERS.find(p => p.detect(text));
  if (!parser) { alert('Bu ekstre biçimi henüz tanınmıyor. Şu an tanınan: ' + PARSERS.map(p => p.name).join(', ')); return; }
  const parsed = parser.parse(lines);
  if (!parsed.lines.length) { alert('Ekstrede işlem satırı bulunamadı.'); return; }
  if (parser.account) { // banka hesap hareketleri (import-account.js)
    const banks = activePayments().filter(p => p.kind !== 'kart' && p.kind !== 'dis');
    const pay = banks.find(p => parser.payHint.test(p.name)) || banks.find(p => p.kind === 'banka') || banks[0];
    S.imp = { parser, parsed, paymentId: pay?.id, fileName: file.name, syncBalance: !!parsed.closing };
    analyzeAccount(S.imp);
    return go('import');
  }
  const pay = activePayments().find(p => parser.payHint.test(p.name)) || activePayments().find(p => p.kind !== 'dis');
  S.imp = { parser, parsed, paymentId: pay?.id, fileName: file.name };
  S.imp.fromId = defaultFrom(S.imp.paymentId);
  S.imp.syncBalance = parsed.debt != null && !!parsed.statementDate;
  analyze(S.imp);
  go('import');
}

// ---------------------------------------------------------------------
// Onay ekranı
// ---------------------------------------------------------------------
const fmtDate = (iso) => iso ? iso.split('-').reverse().join('.') : '';

function impRow(r, i, extra = '') {
  const amt = `<span class="impamt ${r.amount < 0 ? 'neg' : ''}">${r.amount < 0 ? '+' : ''}${money(Math.abs(r.amount))}</span>`;
  return `<label class="improw">
    <input type="checkbox" data-act="impToggle" data-i="${i}" ${r.selected ? 'checked' : ''}>
    <div class="impmain">
      <div class="impdesc">${esc(r.desc)}</div>
      <div class="txsub">${fmtDate(r.date)}${r.installment ? ` · Taksit ${r.installment}${r.total ? ' / toplam ' + money(r.total) : ''} · alış ${fmtDate(r.purchaseDate)}` : ''}${r.kind === 'iade' ? ' · iade' : ''}</div>
      ${extra}
    </div>${amt}</label>`;
}

function viewImport() {
  const I = S.imp;
  if (!I) { S.tab = 'list'; return viewList(); }
  if (I.parser.account) return viewAccountImport();
  const idx = (r) => I.rows.indexOf(r);
  const live = I.rows.filter(r => !r.already);
  const matched = live.filter(r => r.matchId && r.kind !== 'odeme');
  const fresh = live.filter(r => !r.matchId && (r.kind === 'harcama' || r.kind === 'iade'));
  const taksit = live.filter(r => !r.matchId && r.kind === 'taksit');
  const payments = live.filter(r => r.kind === 'odeme');
  const already = I.rows.filter(r => r.already);

  const mine = (t) => `<div class="impmine">↔ Senin kaydın: ${fmtDate(t.date)} · ${esc(txTitle(t))}${t.note ? ' · ' + esc(t.note) : ''}</div>`;
  const matchedHtml = matched.map(r => {
    const t = S.transactions.find(x => x.id === r.matchId);
    const choose = r.cands.length > 1 ? `<div class="impwarn">Aynı tutarda ${r.cands.length} kayıt var, doğru olanı seç:</div>
      <select data-imp="cand" data-i="${idx(r)}">${r.cands.map(c =>
        `<option value="${c.id}" ${c.id === r.matchId ? 'selected' : ''}>${fmtDate(c.date)} · ${esc(txTitle(c))}${c.note ? ' · ' + esc(c.note) : ''}</option>`).join('')}
        <option value="">Hiçbiri — yeni kayıt olarak ekle</option></select>` : '';
    return impRow(r, idx(r), mine(t) + choose);
  }).join('');
  const freshHtml = fresh.map(r => impRow(r, idx(r),
    `<select data-imp="cat" data-i="${idx(r)}">${catOptions('gider', r.catId, 'Kategorisiz')}</select>`)).join('');
  const taksitHtml = taksit.map(r => impRow(r, idx(r), r.fullMatch
    ? `<div class="impmine">Alışverişin tamamını girmişsin (${fmtDate(r.fullMatch.date)} · ${money(r.fullMatch.amount)}), bu yüzden işaretli değil.</div>`
    : `<select data-imp="cat" data-i="${idx(r)}">${catOptions('gider', r.catId, 'Kategorisiz')}</select>`)).join('');
  const orphanHtml = I.orphans.map(t => `<div class="improw"><div class="impmain">
      <div class="impdesc">${esc(txTitle(t))}</div><div class="txsub">${fmtDate(t.date)}${t.note ? ' · ' + esc(t.note) : ''}</div>
    </div><span class="impamt">${money(t.amount)}</span></div>`).join('');

  const payHtml = payments.map(r => {
    const t = r.matchId && S.transactions.find(x => x.id === r.matchId);
    return impRow(r, idx(r), t
      ? `<div class="impmine">↔ Senin transferin: ${fmtDate(t.date)} · ${esc(txTitle(t))}</div>`
      : `<div class="txsub">Transfer olarak eklenir: ${esc(payById(I.fromId)?.name || '?')} → ${esc(payById(I.paymentId)?.name || '?')}</div>`);
  }).join('');
  const fromSel = payments.some(r => !r.matchId) ? `<label>Ödeme Hangi Hesaptan Yapıldı?
    <select data-imp="from">${activePayments().filter(p => p.id !== I.paymentId).map(p =>
      `<option value="${p.id}" ${p.id === I.fromId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : '';

  const pays = activePayments().filter(p => p.kind !== 'dis').map(p => `<option value="${p.id}" ${p.id === I.paymentId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const section = (title, note, html) => html ? `<h3>${title.replace(/ \((\d+)\)$/, ' <span class="cnt">$1</span>')}</h3>${note ? `<p class="muted">${note}</p>` : ''}<div class="impgroup">${html}</div>` : '';

  return `<section>
    <h2>Ekstre: ${esc(I.parser.name)}</h2>
    <p class="muted">Ekstre tarihi ${fmtDate(I.parsed.statementDate)} · ${I.rows.length} satır okundu.<br>
      İşaretli olanlar uygulanır, işaretsizler atlanır.</p>
    ${I.parsed.cards?.length ? `<p class="muted">Ekstredeki kartlar (son 4 hane): ${I.parsed.cards.join(', ')}. Uygulayınca seçili hesaba kaydedilir; fiş okuturken kart buna göre tanınır.</p>` : ''}
    <label>Hesap
      <select data-imp="pay">${pays}</select></label>

    ${section(`✓ Eşleşenler (${matched.length})`, '', matchedHtml)}
    ${section(`Yeni Kayıtlar (${fresh.length})`, '', freshHtml)}
    ${section(`Taksitler (${taksit.length})`, '', taksitHtml)}
    ${section(`Ekstrede Olmayanlar (${I.orphans.length})`, '', orphanHtml)}
    ${section(`Kart Ödemeleri (${payments.length})`, '', payHtml)}
    ${fromSel}
    ${I.parsed.debt != null && I.parsed.statementDate ? `<label class="check"><input type="checkbox" data-imp="sync" ${I.syncBalance ? 'checked' : ''}>
      Kart Borcunu Ekstreyle Eşitle · ${money(I.parsed.debt)}</label>` : ''}
    ${already.length ? `<p class="muted">Daha önce yüklenmiş ${already.length} satır tekrar eklenmedi.</p>` : ''}

    <div class="sticky"><button class="primary" data-act="impApply">Onayla</button></div>
    <button class="ghost wide" data-act="impCancel">Vazgeç</button>
  </section>`;
}

// ---------------------------------------------------------------------
// Uygula
// ---------------------------------------------------------------------
async function applyImport() {
  const I = S.imp;
  if (I.parser.account) return applyAccountImport();
  const stmtInfo = (r) => ({ key: r.key, bank: I.parser.id, statementDate: I.parsed.statementDate });
  let nMatch = 0, nNew = 0;
  const changed = [];
  for (const r of I.rows) {
    if (!r.selected || r.already) continue;
    if (r.matchId) {
      const t = S.transactions.find(x => x.id === r.matchId);
      t.stmt = stmtInfo(r);
      t.bankNote = r.desc; // bankanın yazdığı metin esas alınır (fişten gelen firma adının yerine geçer)
      learnRule(t);
      changed.push(t); nMatch++;
    } else if (r.kind === 'odeme') {
      const t = {
        id: uid(), date: r.date, type: 'transfer', amount: -r.amount, paymentId: I.fromId, toId: I.paymentId,
        categoryIds: [], personIds: [], photoIds: [], note: '', bankNote: r.desc,
        source: 'ekstre', stmt: stmtInfo(r), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      S.transactions.push(t); changed.push(t); nNew++;
    } else {
      const sameAsRule = r.rule && r.rule.categoryIds[0] === r.catId;
      const t = {
        id: uid(), date: r.date, type: 'gider', amount: r.amount, paymentId: I.paymentId,
        categoryIds: r.catId ? [r.catId] : [],
        photoIds: [],
        personIds: sameAsRule ? [...(r.rule.personIds || [])] : [],
        note: '',
        bankNote: r.desc + (r.installment ? ` · Taksit ${r.installment}${r.total ? ' (toplam ' + money(r.total) + ', alış ' + fmtDate(r.purchaseDate) + ')' : ''}` : ''),
        source: 'ekstre', stmt: stmtInfo(r),
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      if (r.catId) { const k = { ...t, bankNote: r.desc }; learnRule(k); }
      S.transactions.push(t); changed.push(t); nNew++;
    }
  }
  // Kart numaralarını hesaba öğret (fiş okuturken doğru kartı seçmek için)
  const acc = payById(I.paymentId);
  const newCards = (I.parsed.cards || []).filter(c => !(acc.cardLast4 ||= []).includes(c));
  if (newCards.length) { acc.cardLast4.push(...newCards); await DB.put('payments', acc); }
  await DB.putMany('transactions', changed);
  // Borcu ekstreyle eşitle: ekstre tarihindeki borç, ekstredeki borç olsun.
  // Ekstreye girmemiş kayıtlar (sonraki ekstreye kalanlar) hesaba katılmaz.
  let diff = 0;
  // Ekstre borcunu sakla: kartın son ödeme tutarı bununla hesaplanır (cards.js)
  if (I.parsed.debt != null && I.parsed.statementDate) (S.meta.stmtDebts ||= {})[`${I.paymentId}|${I.parsed.statementDate}`] = I.parsed.debt;
  if (I.syncBalance && I.parsed.debt != null && I.parsed.statementDate) {
    diff = await setBalanceAt(I.paymentId, -I.parsed.debt, I.parsed.statementDate, new Set(I.orphans.map(t => t.id)));
  }
  await saveMeta();
  const month = (I.parsed.statementDate || todayISO()).slice(0, 7);
  S.imp = null;
  S.month = month;
  toast(`${nMatch} Eşleşme, ${nNew} Yeni Kayıt${diff ? ` · Borç Farkı ${money(Math.abs(diff))} Eşitlendi` : ''}`, diff ? 3500 : 1800);
  go('list');
}

// ---------------------------------------------------------------------
// Olaylar
// ---------------------------------------------------------------------
VIEWS.import = viewImport;
Object.assign(actions, {
  impToggle: (el) => { S.imp.rows[+el.dataset.i].selected = el.checked; },
  impApply: () => applyImport(),
  impCancel: () => { S.imp = null; go('list'); },
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'stmtFile' && el.files[0]) { const f = el.files[0]; el.value = ''; return startImport(f); }
  if (!el.dataset.imp || !S.imp) return;
  const r = S.imp.rows[+el.dataset.i];
  if (el.dataset.imp === 'cat') {
    // Aynı firmanın kategorisi boş (ya da eskisiyle aynı) olan diğer satırlarına da uygula
    const old = r.catId, key = merchantKey(r.desc);
    r.catId = el.value;
    let n = 0;
    S.imp.rows.forEach(o => {
      if (o !== r && !o.matchId && !o.already && o.type === r.type && merchantKey(o.desc) === key && (o.catId === '' || o.catId === old)) { o.catId = el.value; n++; }
    });
    if (n) { render(); toast(`Aynı firmanın ${n} satırına da uygulandı`); }
  }
  if (el.dataset.imp === 'cand') {
    // Seçilen kayıt başka bir satıra verilmişse oradan al (bir kayıt tek satırla eşleşir)
    if (el.value) S.imp.rows.forEach(o => { if (o !== r && o.matchId === el.value) o.matchId = null; });
    r.matchId = el.value || null; r.selected = true; render();
  }
  if (el.dataset.imp === 'pay') {
    S.imp.paymentId = el.value;
    if (S.imp.parser.account) { analyzeAccount(S.imp); return render(); }
    if (S.imp.fromId === el.value) S.imp.fromId = defaultFrom(el.value); analyze(S.imp); render();
  }
  if (el.dataset.imp === 'sync') { S.imp.syncBalance = el.checked; return; }
  if (el.dataset.imp === 'from') { S.imp.fromId = el.value; render(); }
});
