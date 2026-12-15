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

// Fotoğraftaki fişi (en parlak, kâğıt rengi bölge) bulur: arka plandaki masa/deri dokusu
// yazı sanılmasın diye sadece fiş kırpılır. Bulunamazsa fotoğrafın tamamı kullanılır.
function findPaper(img) {
  const W = 240, sc = W / img.naturalWidth, H = Math.round(img.naturalHeight * sc);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  // Parlaklık eşiği: fotoğrafın en parlak %15'lik kısmına yakın değerler "kâğıt" sayılır
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const sorted = Float32Array.from(lum).sort();
  const thr = Math.max(150, sorted[Math.floor(sorted.length * 0.85)] - 45);
  const bright = (x, y) => lum[y * W + x] >= thr;
  // En uzun "çoğunlukla parlak" sütun/satır aralığı
  const longestRun = (n, frac) => {
    let best = [0, n - 1], start = -1, bestLen = 0;
    for (let i = 0; i <= n; i++) {
      if (i < n && frac(i) > 0.45) { if (start < 0) start = i; }
      else if (start >= 0) { if (i - start > bestLen) { bestLen = i - start; best = [start, i - 1]; } start = -1; }
    }
    return bestLen ? best : null;
  };
  const cols = longestRun(W, x => { let n = 0; for (let y = 0; y < H; y++) n += bright(x, y); return n / H; });
  if (!cols) return null;
  const rows = longestRun(H, y => { let n = 0; for (let x = cols[0]; x <= cols[1]; x++) n += bright(x, y); return n / (cols[1] - cols[0] + 1); });
  if (!rows) return null;
  const pad = 4; // küçük resimde birkaç piksel pay
  const x0 = Math.max(0, cols[0] - pad), x1 = Math.min(W - 1, cols[1] + pad);
  const y0 = Math.max(0, rows[0] - pad), y1 = Math.min(H - 1, rows[1] + pad);
  // Çok küçük bir alan bulunduysa güvenme
  if ((x1 - x0) * (y1 - y0) < W * H * 0.08) return null;
  return { x: x0 / sc, y: y0 / sc, w: (x1 - x0 + 1) / sc, h: (y1 - y0 + 1) / sc };
}

// Fotoğrafı fişe kırp, küçült, gri tona çevir ve kontrastı artır (okumayı kolaylaştırır)
async function prepImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const r = findPaper(img) || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    // Fiş genişliği okuma için ~1400 px olsun (uzun fişlerde yükseklik en fazla 4000 px)
    const s = Math.min(1400 / r.w, 4000 / r.h, 2);
    const c = document.createElement('canvas');
    c.width = Math.round(r.w * s);
    c.height = Math.round(r.h * s);
    const ctx = c.getContext('2d');
    ctx.filter = 'grayscale(1) contrast(1.4)';
    ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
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
  // 1b) Kart slipi: "TUTAR" ya da "Kredi Kartı" satırı; tutar aynı satırda ya da bir alt satırda
  if (amount == null) {
    lines.forEach((l, i) => {
      const u = up(l);
      if (amount == null && /^(TUTAR|SATIŞ TUTARI|SATIS TUTARI|KRED[İI] KART[Iİ]?)\b/.test(u) && !/KARŞILIĞI|KARSILIGI/.test(u)) {
        const a = amountsIn(l).concat(amountsIn(lines[i + 1] || ''));
        if (a.length) { amount = a[0]; how = 'TUTAR satırından'; }
      }
    });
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

  // Firma: ilk satırlardan harf ağırlıklı olanı (fişin başında firma adı yazar).
  // Tutar içeren satırlar ve banka/ödeme/kart satırları firma sayılmaz (slipte bankanın adı yazar).
  const notMerchant = /TAR[İI]H|SAAT|F[İI]Ş\s*NO|V\.?\s?D|BANKA|KATILIM|KART|ÖDEME|ODEME|KAREKOD|KDV|TOPLAM|TUTAR|SATIŞ|SATIS|MERS[İI]S|ONAY|POS|[İI]ŞYER[İI]|ORANI/;
  const merchant = lines.slice(0, 5).find(l =>
    (l.match(/[A-Za-zÇĞİÖŞÜçğıöşü]/g) || []).length >= 4 && !amountsIn(l).length && !notMerchant.test(up(l))) || '';

  // Kartın son 4 hanesi: "**** **** **** 1234", "5269 11** **** 1234", "XXXX1234".
  // Yıldızlar bazen "OK OK KOK" ya da tek "*" diye okunur: satır 4 rakamla bitiyor, başka rakam yoksa
  // ve içinde * ya da çok sayıda K/O/X harfi varsa kart numarası sayılır. Tüm adaylar döndürülür.
  const cardCandidates = [];
  for (const m of text.matchAll(/[*Xx×]{2,}[\s*Xx×]*(\d{4})(?!\d)/g)) cardCandidates.push(m[1]);
  for (const l of lines) {
    const m = l.match(/(?<!\d)(\d{4})\s*$/);
    if (!m) continue;
    const rest = l.slice(0, m.index);
    if (/\d/.test(rest) || /TAR[İI]H|SAAT|NO\b|KAS[İI]YER|TERM[İI]NAL|STAN|POS/i.test(rest)) continue;
    if (/[*×]/.test(rest) || (rest.match(/[KkOoXx]/g) || []).length >= 4) cardCandidates.push(m[1]);
  }

  // Ödeme şekli ipucu
  const U = up(text);
  const payKind = /NAK[İI]T/.test(U) ? 'nakit' : /KRED[İI]\s*KART|K\.?\s*KART/.test(U) ? 'kart' : null;

  return { amount, how, date, merchant: merchant.replace(/\s+/g, ' ').trim(), payKind, cardCandidates, text };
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
    // 1. okuma: normal sayfa düzeni (satırlar korunur → tutar, firma)
    await worker.setParameters({ tessedit_pageseg_mode: '3' });
    const { data } = await worker.recognize(canvas);
    r = parseReceipt(data.text || '');
    // 2. okuma (sadece eksik varsa): seyrek metin modu; bükük/eğri fişlerde tarih ve kart numarasını
    // daha iyi yakalar ama satır düzenini kaybeder, bu yüzden sadece eksikleri tamamlar.
    const knownCard = (c) => activePayments().some(p => (p.cardLast4 || []).includes(c));
    if (!r.date || !r.cardCandidates.some(knownCard) || r.amount == null) {
      $('#ocrStatus') && ($('#ocrStatus').textContent = 'Eksikler için ikinci okuma yapılıyor');
      await worker.setParameters({ tessedit_pageseg_mode: '11' });
      const r2 = parseReceipt((await worker.recognize(canvas)).data.text || '');
      await worker.setParameters({ tessedit_pageseg_mode: '3' });
      if (!r.date && r2.date) r.date = r2.date;
      if (r.amount == null && r2.amount != null) { r.amount = r2.amount; r.how = r2.how; }
      r.cardCandidates.push(...r2.cardCandidates);
      r.text += '\n\n--- ikinci okuma ---\n' + r2.text;
    }
    // Birden fazla aday varsa bir hesaba tanımlı olanı tercih et
    r.cardLast4 = r.cardCandidates.find(knownCard) || r.cardCandidates[0] || null;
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
  d.fromReceipt = true; // kayıt listesinde 🧾 işareti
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
  // Kart: slipteki son 4 hane hangi hesaba tanımlıysa o seçilir (POS'un bankası önemli değil)
  const card = r.cardLast4 && activePayments().find(p => (p.cardLast4 || []).includes(r.cardLast4));
  if (card) { d.paymentId = card.id; filled.push(`Kart ****${r.cardLast4} → ${card.name}`); }
  else if (r.cardLast4) filled.push(`Kart ****${r.cardLast4} hiçbir hesaba tanımlı değil. Ayarlar › Hesaplar'dan kartına ekleyebilirsin (ekstre yükleyince de otomatik öğrenilir).`);
  else if (r.payKind === 'nakit') {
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
