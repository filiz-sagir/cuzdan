// =====================================================================
// KREDİ KARTI: hesap kesim ve son ödeme günü
// Kartta p.cutDay (hesap kesim günü) ve p.dueDay (son ödeme günü), 1–31.
// Dönem borcu = hesap kesim günündeki borç − o günden sonra karta yapılan ödemeler.
// =====================================================================

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Ayın o günü; ay kısaysa son gün (ör. 31 → 28 Şubat)
const dayIn = (y, m, day) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));

// Bir son ödeme tarihine ait hesap kesim tarihi: aynı ay (kesim günü ödeme gününden önceyse) ya da önceki ay
function cutFor(due, p) {
  return p.cutDay < p.dueDay ? dayIn(due.getFullYear(), due.getMonth(), p.cutDay)
    : dayIn(due.getFullYear(), due.getMonth() - 1, p.cutDay);
}

// Kartın sıradaki (ya da geçmiş ama ödenmemiş) son ödemesi: { due, cut, amount, days } veya null
function cardDue(p) {
  if (p.kind !== 'kart' || !p.cutDay || !p.dueDay) return null;
  const today = new Date(todayISO() + 'T12:00:00');
  const cycle = (due) => {
    const cut = cutFor(due, p);
    if (cut > today) return { due: iso(due), cut: iso(cut), amount: null, days: Math.round((due - today) / 864e5) }; // dönem sürüyor
    // Bu dönemin ekstresi yüklendiyse bankanın yazdığı borç esas alınır (hesap kesim ±5 gün)
    const stmt = Object.entries(S.meta.stmtDebts || {}).map(([k, v]) => ({ pid: k.split('|')[0], date: k.split('|')[1], debt: v }))
      .find(x => x.pid === p.id && Math.abs(new Date(x.date + 'T12:00:00') - cut) <= 5 * 864e5);
    const from = stmt ? stmt.date : iso(cut);
    const debt = stmt ? stmt.debt : -balanceOf(p.id, from);
    const payments = S.transactions.filter(t => t.type === 'transfer' && t.toId === p.id && t.date > from)
      .sort((a, b) => a.date.localeCompare(b.date));
    const paid = payments.reduce((s, t) => s + t.amount, 0);
    const amount = Math.round((debt - paid) * 100) / 100;
    return { due: iso(due), cut: from, amount, debt, payments, fromStmt: !!stmt, days: Math.round((due - today) / 864e5) };
  };
  // Bu ayın ödemesi geçtiyse ve hâlâ borç varsa (7 güne kadar) onu göster; yoksa sıradakini
  const thisDue = dayIn(today.getFullYear(), today.getMonth(), p.dueDay);
  if (thisDue < today) {
    const late = cycle(thisDue);
    if (late && late.amount > 0 && late.days >= -7) return late;
    return cycle(dayIn(today.getFullYear(), today.getMonth() + 1, p.dueDay));
  }
  return cycle(thisDue);
}

const fmtShort = (isoDate) => new Date(isoDate + 'T12:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });

// Hesap listelerinde kartın altına: "Son Ödeme 3 Ocak · ₺20.400"
function dueLine(p) {
  const d = cardDue(p);
  if (!d) return '';
  if (d.amount === null) return `<small class="muted">Hesap Kesim ${fmtShort(d.cut)}</small>`;
  if (d.amount <= 0) return `<small class="muted">Son Ödeme ${fmtShort(d.due)} · Ödendi</small>`;
  return `<small class="${d.days < 0 ? 'gider' : 'muted'}">Son Ödeme ${fmtShort(d.due)} · ${money(d.amount)}</small>`;
}

// Ekle ekranının üstünde: son ödemeye 5 gün ya da daha az kalan, ödenmemiş kartlar
function cardWarnings() {
  return activePayments().map(p => ({ p, d: cardDue(p) }))
    .filter(({ d }) => d && d.amount > 0 && d.days <= 5)
    .map(({ p, d }) => {
      const when = d.days < 0 ? `${-d.days} Gün Geçti` : d.days === 0 ? 'Bugün' : d.days === 1 ? 'Yarın' : `${d.days} Gün Sonra`;
      return `<div class="warn cardwarn ${d.days <= 1 ? 'urgent' : ''}" data-act="dueInfo" data-id="${p.id}">
        <span><b>${esc(p.name)}</b><br>Son Ödeme ${when} · ${money(d.amount)}</span>
        <button class="warnact" data-act="payCard" data-id="${p.id}">Öde</button></div>`;
    }).join('');
}

Object.assign(actions, {
  // Uyarıya dokununca: tutarın nereden geldiği (sağlama)
  dueInfo: (el) => {
    const p = payById(el.dataset.id), d = cardDue(p);
    if (!d || d.amount === null) return;
    const row = (a, b, cls = '') => `<div class="treeitem"><span>${a}</span><b class="${cls}">${b}</b></div>`;
    // Hesap kesimden önce girilmiş ama ekstrede olmayan harcamalar (sonraki ekstreye kalmış olabilir)
    const loose = d.fromStmt ? [] : S.transactions.filter(t => t.paymentId === p.id && t.type === 'gider' && !t.stmt && t.date <= d.cut)
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
    openModal(`
      <h3>${esc(p.name)} · Son Ödeme ${fmtShort(d.due)}</h3>
      <div class="tree">
        ${row(`${d.fromStmt ? 'Ekstre Borcu' : 'Hesap Kesimdeki Borç'}<br><small class="muted">${fmtShort(d.cut)}${d.fromStmt ? ' · Ekstreden' : ' · Kayıtlardan'}</small>`, money(d.debt))}
        ${d.payments.map(t => row(`Ödeme<br><small class="muted">${fmtShort(t.date)} · ${esc(payById(t.paymentId)?.name || '')}</small>`, '− ' + money(t.amount), 'gelir')).join('')}
        ${row('Kalan', money(d.amount), d.amount > 0 ? 'gider' : '')}
      </div>
      ${d.fromStmt ? '' : `<p class="muted">Ekstredeki dönem borcuyla karşılaştır. Fark varsa ekstreyi yükle; tutar ekstreden alınır.</p>
        ${loose.length ? `<h3>Ekstreyle Eşleşmemiş Harcamalar</h3><div class="tree">${loose.map(t => row(`${esc(txTitle(t))}<br><small class="muted">${fmtShort(t.date)}</small>`, money(t.amount))).join('')}</div>` : ''}`}
      ${d.amount > 0 ? `<button class="primary" data-act="payCard" data-id="${p.id}">Öde</button>` : ''}
      <button class="ghost wide" data-act="close">Kapat</button>`);
  },
  // Uyarıya dokununca: bankadan karta transfer formu, tutar dolu
  payCard: (el) => {
    const p = payById(el.dataset.id), d = cardDue(p);
    const from = (activePayments().find(x => x.kind === 'banka') || activePayments().find(x => x.id !== p.id && x.kind !== 'dis'))?.id;
    closeModal();
    S.draft = { ...newDraft({ type: 'transfer', paymentId: from }), toId: p.id, amount: amountText(Math.max(0, d?.amount || 0)) };
    go('add');
  },
});
