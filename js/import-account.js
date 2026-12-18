// =====================================================================
//  import-account.js — Banka HESAP HAREKETLERİ yükleme (kart ekstresinden ayrı)
//
//  Her satır: tarih, hareket tipi, açıklama, tutar (eksi = çıkış), bakiye.
//  Satırlar uygulamadaki kayıtlarla eşleştirilir; eşleşmeyenler Gider / Gelir /
//  Transfer olarak eklenebilir. Hesap bakiyesi dosyadaki son bakiyeyle eşitlenebilir.
//  Eşleşen kayıtlara t.acct yazılır (kart ekstresinin t.stmt'sinden ayrı), böylece
//  karttan gelen bir kart ödemesi transferi hesap hareketiyle de eşleşebilir.
// =====================================================================
'use strict';

const ACC_TYPES = ['Gelen Transfer', 'Giden Transfer', 'Ödeme', 'Diğer', 'Vergi Kesintisi', 'Alış/Satış',
  'Para Çekme', 'Para Yatırma', 'Faiz', 'Masraf', 'Komisyon', 'Kart İşlemi'];
const trDot = (s) => { const [d, m, y] = s.split('.'); return `${y}-${m}-${d}`; };

PARSERS.unshift({
  id: 'enpara-hesap',
  name: 'Enpara Hesap Hareketleri',
  account: true,
  payHint: /enpara/i,
  detect: (text) => /Enpara/i.test(text) && /Hareket tipi/i.test(text) && /IBAN/i.test(text),
  parse(lines) {
    const text = lines.join('\n');
    const end = text.match(/Bitiş tarihi\s*:\s*(\d{4})(\d{2})(\d{2})/i);
    const re = /^(\d{2}\.\d{2}\.\d{4})\s+(.*?)\s*(-?[\d.]+,\d{2}) TL\s+(-?[\d.]+,\d{2}) TL$/;
    const out = [];
    let inTable = false, pend = [], prev = null;
    // Uzun açıklamalar satırın üstüne ve altına bölünür: üstteki satırlar sonraki harekete,
    // bir hareketin üstüne kaç satır taştıysa altındaki o kadar satır da ona aittir.
    const flushPost = () => {
      if (prev && prev.pre && !prev.postDone && pend.length) {
        prev.desc = (prev.desc + ' ' + pend.splice(0, prev.pre).join(' ')).trim();
        prev.postDone = true;
      }
    };
    for (const l of lines) {
      if (/^Tarih Hareket tipi/i.test(l)) { inTable = true; pend = []; continue; }
      if (!inTable) continue;
      if (/^Bu belgede|^Sayfa \d|^www\.|^[ΓΘ]$/i.test(l)) { flushPost(); pend = []; inTable = false; continue; }
      const m = l.match(re);
      if (!m) { pend.push(l); continue; }
      flushPost();
      let [, d, mid, amt, bal] = m;
      const type = ACC_TYPES.find(t => mid.startsWith(t)) || mid.split(' ')[0];
      let desc = mid.slice(type.length).trim();
      const row = { date: trDot(d), btype: type, desc, amount: trNum(amt.replace('-', '')) * (amt.startsWith('-') ? -1 : 1),
        balance: trNum(bal.replace('-', '')) * (bal.startsWith('-') ? -1 : 1), pre: pend.length };
      if (pend.length) row.desc = (pend.join(' ') + ' ' + row.desc).trim();
      pend = [];
      out.push(row); prev = row;
    }
    flushPost();
    out.forEach(r => {
      r.desc = r.desc.replace(/TCKN:\s*\d+\s*/i, '').replace(/,\s*$/, '').replace(/\s+/g, ' ').trim() || r.btype;
      delete r.pre; delete r.postDone;
    });
    // Son bakiye: en yeni tarihli hareketten sonraki bakiye (dosya yeniden eskiye ya da tersi sıralı olabilir)
    const desc = out.length > 1 && out[0].date >= out[out.length - 1].date;
    const last = desc ? out[0] : out[out.length - 1];
    return { lines: out, statementDate: end ? `${end[1]}-${end[2]}-${end[3]}` : last?.date,
      closing: last ? { date: last.date, balance: last.balance } : null };
  },
});

// Kaydın bu hesaba etkisi: giriş artı, çıkış eksi
function flowOn(t, pid) {
  if (t.type === 'transfer') return (t.toId === pid ? t.amount : 0) - (t.paymentId === pid ? t.amount : 0);
  if (t.paymentId !== pid) return 0;
  return t.type === 'gider' ? -t.amount : t.amount;
}

// Kart ödemesi hangi karta? Açıklamada kartın adı geçiyorsa o; tek kart varsa o.
function guessCard(desc) {
  const cards = activePayments().filter(p => p.kind === 'kart');
  const word = (p) => p.name.split(' ')[0];
  return (cards.find(p => new RegExp(word(p), 'i').test(desc)) || (cards.length === 1 ? cards[0] : null))?.id || '';
}

function analyzeAccount(I) {
  const { parser, parsed, paymentId: pid } = I;
  const seen = {};
  const known = new Set(S.transactions.filter(t => t.acct).map(t => t.acct.key));
  const xfer = S.meta.xferRules || {};
  const rows = parsed.lines.map(l => {
    const base = [parser.id, l.date, l.desc, l.amount].join('|');
    seen[base] = (seen[base] || 0) + 1;
    const key = base + '|' + seen[base];
    // Varsayılan tür: kart ödemesi → transfer; daha önce transfer seçilen açıklama → transfer; değilse işarete göre
    const xr = xfer[merchantKey(l.desc)];
    let type = l.amount < 0 ? 'gider' : 'gelir', other = '';
    if (l.amount < 0 && /kredi kart/i.test(l.desc)) { type = 'transfer'; other = guessCard(l.desc); }
    else if (xr && payById(xr) && xr !== pid) { type = 'transfer'; other = xr; }
    const rule = type !== 'transfer' ? findRule(l.desc) : null;
    const catId = rule && catById(rule.categoryIds[0])?.type === type ? rule.categoryIds[0] : '';
    return { ...l, key, already: known.has(key), matchId: null, cands: [], type, other, catId, rule };
  });
  const pool = S.transactions.filter(t => !t.acct && (t.paymentId === pid || t.toId === pid));
  const live = rows.filter(r => !r.already);
  for (const r of live) {
    r.cands = pool.filter(t => near(flowOn(t, pid), r.amount) && dayDiff(t.date, r.date) <= MATCH_DAYS)
      .sort((a, b) => dayDiff(a.date, r.date) - dayDiff(b.date, r.date));
  }
  const used = new Set();
  [...live].sort((a, b) => a.cands.length - b.cands.length).forEach(r => {
    const c = r.cands.find(t => !used.has(t.id));
    if (c) { r.matchId = c.id; used.add(c.id); }
  });
  rows.forEach(r => { r.selected = !r.already; });
  const dates = rows.map(r => r.date).sort();
  I.orphans = dates.length ? pool.filter(t => !used.has(t.id) && t.date >= dates[0] && t.date <= dates[dates.length - 1] && flowOn(t, pid)) : [];
  I.rows = rows;
}

function viewAccountImport() {
  const I = S.imp;
  const idx = (r) => I.rows.indexOf(r);
  const live = I.rows.filter(r => !r.already);
  const matched = live.filter(r => r.matchId), fresh = live.filter(r => !r.matchId);
  const already = I.rows.filter(r => r.already);
  const amt = (v) => `<span class="impamt ${v < 0 ? 'out' : 'in'}">${v < 0 ? '−' : '+'}${money(Math.abs(v))}</span>`;
  const row = (r, extra, below = '') => `<label class="improw">
    <input type="checkbox" data-act="impToggle" data-i="${idx(r)}" ${r.selected ? 'checked' : ''}>
    <div class="impmain"><div class="impdesc">${esc(r.desc)}</div>
      <div class="txsub">${fmtDate(r.date)} · ${esc(r.btype)}</div>${extra}</div>${amt(r.amount)}${below}</label>`;

  const matchedHtml = matched.map(r => {
    const t = S.transactions.find(x => x.id === r.matchId);
    const choose = r.cands.length > 1 ? `<select data-imp="cand" data-i="${idx(r)}">${r.cands.map(c =>
      `<option value="${c.id}" ${c.id === r.matchId ? 'selected' : ''}>${fmtDate(c.date)} · ${esc(txTitle(c))}${c.note ? ' · ' + esc(c.note) : ''}</option>`).join('')}
      <option value="">Hiçbiri, Yeni Ekle</option></select>` : '';
    return row(r, `<div class="impmine">↔ ${fmtDate(t.date)} · ${esc(txTitle(t))}${t.note ? ' · ' + esc(t.note) : ''}</div>${choose}`);
  }).join('');

  const others = (r) => activePayments().filter(p => p.id !== I.paymentId);
  const freshHtml = fresh.map(r => {
    const i = idx(r);
    const typeSel = `<select class="imptype" data-imp="atype" data-i="${i}">${['gider', 'gelir', 'transfer'].map(k =>
      `<option value="${k}" ${k === r.type ? 'selected' : ''}>${TYPE_LABEL[k]}</option>`).join('')}</select>`;
    const detail = r.type === 'transfer'
      ? `<select data-imp="other" data-i="${i}" class="${r.other ? '' : 'bad'}"><option value="">${r.amount < 0 ? 'Nereye' : 'Nereden'}</option>${others(r).map(p =>
          `<option value="${p.id}" ${p.id === r.other ? 'selected' : ''}>${r.amount < 0 ? '→ ' : '← '}${esc(p.name)}</option>`).join('')}</select>`
      : `<select data-imp="cat" data-i="${i}">${catOptions(r.type, r.catId, 'Kategorisiz')}</select>`;
    return row(r, '', `<div class="impsel">${typeSel}${detail}</div>`);
  }).join('');

  const orphanHtml = I.orphans.map(t => `<div class="improw"><div class="impmain">
      <div class="impdesc">${esc(txTitle(t))}</div><div class="txsub">${fmtDate(t.date)}${t.note ? ' · ' + esc(t.note) : ''}</div>
    </div>${amt(flowOn(t, I.paymentId))}</div>`).join('');

  const pays = activePayments().filter(p => p.kind !== 'dis' && p.kind !== 'kart').map(p =>
    `<option value="${p.id}" ${p.id === I.paymentId ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const section = (title, n, html, note = '') => html ? `<h3>${title} <span class="cnt">${n}</span></h3>${note ? `<p class="muted">${note}</p>` : ''}<div class="impgroup">${html}</div>` : '';
  const c = I.parsed.closing;

  return `<section>
    <h2>${esc(I.parser.name)}</h2>
    <p class="muted">${I.rows.length} hareket okundu. İşaretli olanlar uygulanır.</p>
    <label>Hesap <select data-imp="pay">${pays}</select></label>
    ${section('✓ Eşleşenler', matched.length, matchedHtml)}
    ${section('Yeni Hareketler', fresh.length, freshHtml)}
    ${section('Dosyada Olmayanlar', I.orphans.length, orphanHtml, 'Bu dönemde uygulamada var, bankada yok. Yanlış hesaba girilmiş olabilir.')}
    ${c ? `<label class="check"><input type="checkbox" data-imp="sync" ${I.syncBalance ? 'checked' : ''}>
      Bakiyeyi Eşitle · ${money(c.balance)} · ${fmtDate(c.date)}</label>` : ''}
    ${already.length ? `<p class="muted">Daha önce yüklenmiş ${already.length} hareket tekrar eklenmedi.</p>` : ''}
    <div class="sticky"><button class="primary" data-act="impApply">Onayla</button></div>
    <button class="ghost wide" data-act="impCancel">Vazgeç</button>
  </section>`;
}

async function applyAccountImport() {
  const I = S.imp, pid = I.paymentId;
  const miss = I.rows.find(r => r.selected && !r.already && !r.matchId && r.type === 'transfer' && !r.other);
  if (miss) return toast('Transfer İçin Hesap Seç');
  const info = (r) => ({ key: r.key, bank: I.parser.id, date: r.date });
  const now = () => new Date().toISOString();
  let nMatch = 0, nNew = 0;
  const changed = [];
  for (const r of I.rows) {
    if (!r.selected || r.already) continue;
    if (r.matchId) {
      const t = S.transactions.find(x => x.id === r.matchId);
      t.acct = info(r);
      if (!t.bankNote) t.bankNote = r.desc;
      learnRule(t);
      changed.push(t); nMatch++;
      continue;
    }
    const base = { id: uid(), date: r.date, categoryIds: [], personIds: [], photoIds: [], note: '', bankNote: r.desc,
      source: 'ekstre', acct: info(r), createdAt: now(), updatedAt: now() };
    let t;
    if (r.type === 'transfer') {
      const out = r.amount < 0;
      t = { ...base, type: 'transfer', amount: Math.abs(r.amount), paymentId: out ? pid : r.other, toId: out ? r.other : pid };
      if (!/kredi kart/i.test(r.desc)) (S.meta.xferRules ||= {})[merchantKey(r.desc)] = r.other; // bir dahakine hatırla
    } else {
      const sameAsRule = r.rule && r.rule.categoryIds[0] === r.catId;
      t = { ...base, type: r.type, amount: r.type === 'gider' ? -r.amount : r.amount, paymentId: pid,
        categoryIds: r.catId ? [r.catId] : [], personIds: sameAsRule ? [...(r.rule.personIds || [])] : [] };
      learnRule(t);
    }
    S.transactions.push(t); changed.push(t); nNew++;
  }
  await DB.putMany('transactions', changed);
  let diff = 0;
  const c = I.parsed.closing;
  if (I.syncBalance && c) diff = await setBalanceAt(pid, c.balance, c.date, new Set(I.orphans.map(t => t.id)));
  await saveMeta();
  S.imp = null;
  S.month = (c?.date || todayISO()).slice(0, 7);
  S.filter = { ...S.filter, accountId: pid };
  toast(`${nMatch} Eşleşme, ${nNew} Yeni Hareket${diff ? ` · Bakiye Farkı ${money(Math.abs(diff))} Eşitlendi` : ''}`, diff ? 3500 : 1800);
  go('list');
}

document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el.dataset.imp || !S.imp?.parser.account) return;
  const r = S.imp.rows[+el.dataset.i];
  if (el.dataset.imp === 'atype') {
    r.type = el.value;
    if (r.type === 'transfer' && !r.other) r.other = /kredi kart/i.test(r.desc) ? guessCard(r.desc) : '';
    if (r.catId && catById(r.catId)?.type !== r.type) r.catId = '';
    render();
  }
  if (el.dataset.imp === 'other') { r.other = el.value; el.classList.toggle('bad', !el.value); }
});
