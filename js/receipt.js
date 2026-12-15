// =====================================================================
//  receipt.js — Fiş okutma (telefonda, Tesseract.js ile)
//
//  Akış: fotoğraf çek/seç → telefonda yazıya çevir → tutar, tarih, firma bulunur
//        → Ekle formuna aktarılır → sen kontrol edip kaydedersin.
//  Fotoğraf HİÇBİR YERDE SAKLANMAZ ve hiçbir yere gönderilmez; okunduktan sonra atılır.
//  İlk kullanımda okuma araçları (~10 MB) bu uygulamanın kendi sitesinden bir kez iner.
// =====================================================================
'use strict';

const OCR_BASE = 'vendor/tesseract/';
const OCR_MAX = 2000; // okuma öncesi fotoğrafın küçültüleceği uzun kenar (px)
let _ocrWorker = null;
let _ocrProgress = null;

function loadScriptOnce(src) {
  if (document.querySelector(`script[src="${src}"]`)) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

async function getOcrWorker() {
  if (_ocrWorker) return _ocrWorker;
  await loadScriptOnce(OCR_BASE + 'tesseract.min.js');
  const base = new URL(OCR_BASE, location.href).href;
  _ocrWorker = await Tesseract.createWorker('tur', 1, {
    workerPath: base + 'worker.min.js',
    corePath: base + 'core',
    langPath: base + 'lang',
    workerBlobURL: false,
    logger: (m) => _ocrProgress && _ocrProgress(m),
  });
  return _ocrWorker;
}

// Fotoğrafı küçült, gri tona çevir ve kontrastı artır (okumayı kolaylaştırır)
async function prepImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, OCR_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    const ctx = c.getContext('2d');
    ctx.filter = 'grayscale(1) contrast(1.4)';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------------------------------------------------------------------
// Okunan metinden bilgileri çıkar
// ---------------------------------------------------------------------
function parseReceipt(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const up = (l) => l.toLocaleUpperCase('tr-TR');
  // "1.234,56"  "125,50"  "125.50"  "125, 50" gibi tutarlar
  const amtRe = /(\d{1,3}(?:\.\d{3})+|\d+)\s?[,.]\s?(\d{2})(?!\d)/g;
  const amountsIn = (l) => [...l.matchAll(amtRe)].map(m => parseFloat(m[1].replace(/\./g, '') + '.' + m[2]));

  let amount = null, how = '';
  // 1) "TOPLAM" satırı (KDV ve ARA TOPLAM hariç); birden fazlaysa en alttaki
  for (const l of lines) {
    const u = up(l);
    if (/TOPLAM|TOTAL|GENEL\s*TUTAR/.test(u) && !/KDV|ARA\s*TOP|TOPKDV|İNDİRİM|INDIRIM/.test(u)) {
      const a = amountsIn(l);
      if (a.length) { amount = a[a.length - 1]; how = 'TOPLAM satırından'; }
    }
  }
  // 2) Yıldızlı tutarların en büyüğü (Türk fişlerinde tutarlar * ile yazılır)
  if (amount == null) {
    const star = lines.flatMap(l => [...l.matchAll(/\*\s?(\d[\d.]*\s?[,.]\s?\d{2})/g)].map(m => amountsIn(m[1])[0]).filter(Boolean));
    if (star.length) { amount = Math.max(...star); how = 'en büyük * tutardan'; }
  }
  // 3) En büyük tutar
  if (amount == null) {
    const all = lines.flatMap(amountsIn);
    if (all.length) { amount = Math.max(...all); how = 'en büyük tutardan (emin değil)'; }
  }

  // Tarih: 15.12.2026 / 15-12-2026 / 15/12/2026 / 15.12.26 / 5.12.2026
  // (Okuma hatasında O→0, l/I→1 düzeltilir.) Bulunamazsa formdaki tarih (bugün) kalır.
  let date = null;
  const fixed = text.replace(/(?<=\d)[Oo](?=\d)|(?<=\d)[Oo]\b|\b[Oo](?=\d)/g, '0').replace(/(?<=\d)[lI]|[lI](?=\d)/g, '1');
  for (const m of fixed.matchAll(/(?<!\d)(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?!\d)/g)) {
    let [, d, mo, y] = m;
    if (y.length === 2) y = '20' + y;
    if (+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 && +y >= 2000 && +y <= 2099) {
      date = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`; break;
    }
  }

  // Firma: ilk satırlardan harf ağırlıklı olanı (fişin başında firma adı yazar)
  const merchant = lines.slice(0, 5).find(l =>
    (l.match(/[A-Za-zÇĞİÖŞÜçğıöşü]/g) || []).length >= 4 && !/TAR[İI]H|SAAT|F[İI]Ş\s*NO|V\.?D/i.test(l)) || '';

  // Ödeme şekli ipucu
  const U = up(text);
  const payKind = /NAK[İI]T/.test(U) ? 'nakit' : /KRED[İI]\s*KART|K\.?\s*KART/.test(U) ? 'kart' : null;

  return { amount, how, date, merchant: merchant.replace(/\s+/g, ' ').trim(), payKind, text };
}

// ---------------------------------------------------------------------
// Fiş okut → forma aktar
// ---------------------------------------------------------------------
async function scanReceipt(file) {
  readDraftInputs();
  openModal(`
    <h3>Fiş okunuyor…</h3>
    <p class="muted" id="ocrStatus">Hazırlanıyor</p>
    <div class="bartrack"><div class="barfill pay" id="ocrBar" style="width:2%"></div></div>
    <p class="muted">İlk seferde okuma araçları bir kez iner (~10 MB), sonra hızlanır.
      Fotoğraf saklanmaz ve hiçbir yere gönderilmez.</p>`);
  _ocrProgress = (m) => {
    const st = $('#ocrStatus'), bar = $('#ocrBar');
    if (!st) return;
    const labels = { 'loading tesseract core': 'Okuma aracı yükleniyor', 'loading language traineddata': 'Türkçe dil verisi yükleniyor',
      'initializing api': 'Başlatılıyor', 'recognizing text': 'Yazılar okunuyor' };
    st.textContent = labels[m.status] || m.status;
    if (m.status === 'recognizing text') bar.style.width = Math.max(2, Math.round(m.progress * 100)) + '%';
  };

  let canvas = null, r;
  try {
    canvas = await prepImage(file);
    const worker = await getOcrWorker();
    const { data } = await worker.recognize(canvas);
    r = parseReceipt(data.text || '');
  } catch (e) {
    closeModal();
    alert('Fiş okunamadı. Daha aydınlık bir ortamda, fişi düz tutarak tekrar dene.');
    return;
  } finally {
    // Fotoğrafı bellekten at
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    _ocrProgress = null;
  }

  // Forma aktar (sadece bulunanlar; mevcut seçimlerin üzerine yazılmaz)
  const d = S.draft, filled = [];
  if (d.type === 'transfer') d.type = 'gider';
  if (r.amount) { d.amount = r.amount.toFixed(2).replace('.', ','); filled.push(`Tutar: ${money(r.amount)} (${r.how})`); }
  if (r.date) { d.date = r.date; filled.push(`Tarih: ${r.date.split('-').reverse().join('.')}`); }
  else filled.push(`Tarih okunamadı, formdaki tarih kaldı (${d.date.split('-').reverse().join('.')})`);
  if (r.merchant) {
    d.receiptMerchant = r.merchant; // kaydedince "bu firma → bu kategori" öğrenilsin
    // Firma adı "Ekstre açıklaması"na yazılır; ekstre yüklenince bankanın yazdığıyla değiştirilir
    if (!d.bankNote) { d.bankNote = r.merchant; filled.push(`Firma → Ekstre açıklaması: ${r.merchant}`); }
    const rule = !d.categoryIds.length && findRule(r.merchant);
    if (rule) {
      d.categoryIds = [...rule.categoryIds];
      if (!d.personIds.length) d.personIds = [...(rule.personIds || [])];
      filled.push(`Kategori (daha önceki seçiminden): ${d.categoryIds.map(catPath).join(', ')}`);
    }
  }
  if (r.payKind === 'nakit') {
    const cash = activePayments().find(p => p.kind === 'nakit');
    if (cash) { d.paymentId = cash.id; filled.push(`Ödeme: ${cash.name}`); }
  }
  render();
  openModal(`
    <h3>${filled.length ? 'Fişten aktarılanlar' : 'Fişte bilgi bulunamadı'}</h3>
    ${filled.length ? `<ul class="filled">${filled.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <p class="muted">Kaydetmeden önce kontrol et. Fotoğraf silindi, saklanmadı.</p>
    <details><summary>Okunan metin</summary><pre class="ocrtext">${esc(r.text)}</pre></details>
    <button class="primary" data-act="close">Tamam</button>`);
}

document.addEventListener('change', (e) => {
  if (e.target.id === 'receiptFile' && e.target.files[0]) {
    const f = e.target.files[0];
    e.target.value = ''; // dosya seçimini temizle
    scanReceipt(f);
  }
});
