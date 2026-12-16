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
    const debt = -balanceOf(p.id, iso(cut));
    const paid = S.transactions.filter(t => t.type === 'transfer' && t.toId === p.id && t.date > iso(cut))
      .reduce((s, t) => s + t.amount, 0);
    const amount = Math.round((debt - paid) * 100) / 100;
    return { due: iso(due), cut: iso(cut), amount, days: Math.round((due - today) / 864e5) };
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
      return `<div class="warn ${d.days <= 1 ? 'urgent' : ''}" data-act="payCard" data-id="${p.id}">
        <b>${esc(p.name)}</b> · Son Ödeme ${when} · ${money(d.amount)} <span class="warnact">Öde ›</span></div>`;
    }).join('');
}

Object.assign(actions, {
  // Uyarıya dokununca: bankadan karta transfer formu, tutar dolu
  payCard: (el) => {
    const p = payById(el.dataset.id), d = cardDue(p);
    const from = (activePayments().find(x => x.kind === 'banka') || activePayments().find(x => x.id !== p.id && x.kind !== 'dis'))?.id;
    S.draft = { ...newDraft({ type: 'transfer', paymentId: from }), toId: p.id, amount: amountText(Math.max(0, d?.amount || 0)) };
    go('add');
  },
});
