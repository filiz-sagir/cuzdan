// =====================================================================
// BÜTÇE — her kategoriye aylık tutar; bütçe sekmesinde plan ve gerçekleşen
// Bütçeler S.meta.budgets içinde: { kategoriId: aylık tutar }. Her ay aynen geçerlidir.
// Bir kategorinin bütçesi = kendi tutarı + alt kategorilerinin bütçeleri.
// =====================================================================

const budgets = () => (S.meta.budgets ||= {});
const hasBudget = () => Object.values(budgets()).some(v => v > 0);
const ownBudget = (id) => budgets()[id] || 0;
// Kendi + alt kategorilerin toplamı
const budgetOf = (id) => ownBudget(id) + S.categories.filter(c => c.parentId === id && !c.archived).reduce((a, c) => a + budgetOf(c.id), 0);

// Bir ayda kategoriye (ve altına) giden tutar; bölünmüş fişte kalemler ayrı sayılır, iade düşer
function actualByCat(ym, type) {
  const m = new Map();
  for (const t of txOfMonth(ym)) {
    if (t.type !== type) continue;
    for (const p of parts(t)) {
      const ids = p.categoryId ? ancestors(p.categoryId).map(c => c.id) : [null];
      ids.forEach(id => m.set(id, (m.get(id) || 0) + p.amount));
    }
  }
  return m;
}

// Ayın ne kadarı geçti (0–1); geçmiş ay 1, gelecek ay 0
function monthPace(ym) {
  const now = todayISO().slice(0, 7);
  if (ym < now) return 1;
  if (ym > now) return 0;
  const d = new Date(), days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return d.getDate() / days;
}

function budgetBar(spent, budget, pace, type) {
  const r = budget ? spent / budget : 0;
  const cls = type === 'gelir' ? 'ok' : r > 1 ? 'over' : r >= 0.8 ? 'near' : 'ok';
  return `<div class="bbar ${cls}"><div style="width:${Math.min(100, Math.max(0, r * 100)).toFixed(1)}%"></div>
    ${pace > 0 && pace < 1 ? `<i style="left:${(pace * 100).toFixed(1)}%"></i>` : ''}</div>`;
}

// Grup başlığı: "Gider   ₺11.800 / ₺15.500"
const groupHead = (title, actual, budget) =>
  `<h3 class="hrow">${title}<b class="htot">${money(actual)} <small>/ ${money(budget)}</small></b></h3>`;

// Bütçe sekmesi
function viewBudget() {
  return `<section>${monthNav()}
    ${hasBudget() ? budgetSection() : `<div class="budgetempty"><p class="muted">Henüz Bütçe Yok</p>
      <button class="primary" data-act="budEdit">Bütçe Oluştur</button></div>`}</section>`;
}

// Bütçe özeti ve kategoriler
function budgetSection() {
  const ym = S.month, pace = monthPace(ym);
  const tot = totals(txOfMonth(ym));
  const roots = (type) => childrenOf(null, type);
  const sumB = (type) => roots(type).reduce((a, c) => a + budgetOf(c.id), 0);
  const bIn = sumB('gelir'), bOut = sumB('gider');

  const rows = (type) => {
    const act = actualByCat(ym, type);
    const row = (c, depth) => {
      const b = budgetOf(c.id), a = act.get(c.id) || 0;
      if (!b && !a) return '';
      const kids = childrenOf(c.id, type).filter(k => budgetOf(k.id) || act.get(k.id));
      const open = S.budOpen.has(c.id);
      const left = b - a;
      return `<div class="brow" style="padding-left:${12 + depth * 16}px" ${kids.length ? `data-act="budToggle" data-id="${c.id}"` : ''}>
          <div class="btop"><span>${kids.length ? `<i class="caret ${open ? 'open' : ''}">›</i>` : ''}${esc(c.name)}</span>
          <b>${money(a)}${b ? ` <small>/ ${money(b)}</small>` : ''}</b></div>
          ${b ? budgetBar(a, b, type === 'gider' ? pace : 0, type) : ''}
          ${b && type === 'gider' ? `<small class="${left < 0 ? 'gider' : 'muted'}">${left < 0 ? `${money(-left)} Aştı` : left ? `${money(left)} Kaldı` : 'Doldu'}</small>` : ''}
          ${!b ? `<small class="muted">Bütçesiz</small>` : ''}
        </div>${open ? kids.map(k => row(k, depth + 1)).join('') : ''}`;
    };
    // Bütçesi olan ana kategoriler; bütçesizlerin harcaması tek satırda
    const withB = roots(type).filter(c => budgetOf(c.id));
    const noB = roots(type).filter(c => !budgetOf(c.id)).reduce((s, c) => s + (act.get(c.id) || 0), 0) + (act.get(null) || 0);
    return withB.map(c => row(c, 0)).join('')
      + (noB ? `<div class="brow"><div class="btop"><span>Bütçesiz ${type === 'gider' ? 'Harcamalar' : 'Gelirler'}</span><b>${money(noB)}</b></div></div>` : '');
  };

  return `
    <div class="hrow"><h3>Bütçe</h3><button class="mini" data-act="budEdit">Düzenle</button></div>
    <div class="bsum">
      <div><small>Gelir Bütçesi</small><b class="gelir">${money(bIn)}</b><small>Gelen ${money(tot.gelir)}</small></div>
      <div><small>Gider Bütçesi</small><b class="gider">${money(bOut)}</b><small>Harcanan ${money(tot.gider)}</small></div>
      <div class="wide"><small>Planlanan Birikim</small><b class="${bIn - bOut < 0 ? 'gider' : ''}">${money(bIn - bOut)}</b>
        <small>Şu An ${money(tot.gelir - tot.gider)}</small></div>
    </div>
    ${bOut ? `${groupHead('Gider', tot.gider, bOut)}<div class="blist">${rows('gider')}</div>` : ''}
    ${bIn ? `${groupHead('Gelir', tot.gelir, bIn)}<div class="blist">${rows('gelir')}</div>` : ''}`;
}

// Bütçeyi düzenle: kategori ağacı, her satırda tutar kutusu
function viewBudgetEdit() {
  const type = S.budType;
  const row = (c, depth) => {
    const kids = childrenOf(c.id, type);
    const open = S.budOpen.has('e' + c.id);
    const own = ownBudget(c.id);
    return `<div class="treeitem" style="padding-left:${12 + depth * 18}px">
        <span ${kids.length ? `class="tog" data-act="budToggle" data-id="e${c.id}"` : ''}>${kids.length ? `<i class="caret ${open ? 'open' : ''}">›</i>` : '<i class="caret"></i>'}${esc(c.name)}
          ${kids.length ? `<small class="muted" data-budsum="${c.id}"></small>` : ''}</span>
        <input class="budin" data-id="${c.id}" inputmode="decimal" autocomplete="off" placeholder="—" value="${own ? amountText(own) : ''}">
      </div>${kids.length && open ? kids.map(k => row(k, depth + 1)).join('') : ''}`;
  };
  setTimeout(budgetSums, 0);
  return `<section>
    <div class="pagehead"><button data-act="budDone">‹ Bütçe</button><h2>Bütçeyi Düzenle</h2></div>
    <div class="seg small">
      <button class="${type === 'gider' ? 'on gider' : ''}" data-act="budType" data-v="gider">Gider</button>
      <button class="${type === 'gelir' ? 'on gelir' : ''}" data-act="budType" data-v="gelir">Gelir</button>
    </div>
    <div class="tree budtree">${childrenOf(null, type).map(c => row(c, 0)).join('')}</div>
    <div class="treeitem budtotal"><span>${type === 'gider' ? 'Gider' : 'Gelir'} Bütçesi Toplamı</span><b id="budTotal"></b></div>
    <button class="primary" data-act="budDone">Bitti</button>
  </section>`;
}

// Düzenleme ekranında toplamları yenile (yeniden çizmeden, klavye kapanmasın)
function budgetSums() {
  document.querySelectorAll('[data-budsum]').forEach(el => {
    const id = el.dataset.budsum, sub = budgetOf(id) - ownBudget(id);
    el.textContent = sub ? ` ${amountText(budgetOf(id))}` : '';
  });
  const t = $('#budTotal');
  if (t) t.textContent = money(childrenOf(null, S.budType).reduce((a, c) => a + budgetOf(c.id), 0));
}

// Excel "Bütçe" sayfası: ay × kategori, bütçe / gerçekleşen / fark
function budgetSheetRows(months) {
  const rows = [['Ay', 'Tür', 'Kategori', 'Bütçe', 'Gerçekleşen', 'Fark']];
  for (const m of months) {
    for (const type of ['gelir', 'gider']) {
      const act = actualByCat(m, type);
      const walk = (parent) => childrenOf(parent, type).forEach(c => {
        const b = budgetOf(c.id);
        if (b) rows.push([monthLabel(m), TYPE_LABEL[type], catPath(c.id), b, Math.round((act.get(c.id) || 0) * 100) / 100,
          Math.round((b - (act.get(c.id) || 0)) * 100) / 100]);
        walk(c.id);
      });
      walk(null);
    }
  }
  return rows;
}

Object.assign(S, { budOpen: new Set(), budType: 'gider', budgetEdit: false });
Object.assign(actions, {
  budEdit: () => { S.budgetEdit = true; go('budget'); },
  budDone: async () => { await saveMeta(); S.budgetEdit = false; go('budget'); },
  budType: (el) => { S.budType = el.dataset.v; render(); },
  budToggle: (el) => { const id = el.dataset.id; S.budOpen.has(id) ? S.budOpen.delete(id) : S.budOpen.add(id); render(); },
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el.classList.contains('budin')) return;
  const n = Math.abs(parseAmount(el.value) || 0);
  if (n) budgets()[el.dataset.id] = n; else delete budgets()[el.dataset.id];
  el.value = n ? amountText(n) : '';
  budgetSums();
  saveMeta();
});
