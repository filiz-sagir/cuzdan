// =====================================================================
//  photos.js — Bir önceki sürümde kayıtlara eklenmiş fotoğraflar
//  Artık yeni fotoğraf saklanmıyor (fişler receipt.js ile okunup atılıyor).
//  Eski fotoğraflar görüntülenip kaldırılabilir; hiçbir kayda bağlı olmayanlar açılışta silinir.
// =====================================================================
'use strict';

const _photoUrls = {};      // id → ekranda göstermek için geçici adres

// Kayda bağlı fotoğrafların küçük resimleri (yeni fotoğraf eklenmez; fişler saklanmıyor)
function photoPicker(ids) {
  return `<div class="thumbs">
    ${ids.map(id => `<img class="thumb" data-photo="${id}" data-act="photoView" data-id="${id}" alt="Fiş">`).join('')}
  </div>`;
}

// Ekrandaki <img data-photo> etiketlerine resmi yükler
async function hydratePhotos() {
  for (const img of document.querySelectorAll('img[data-photo]')) {
    const id = img.dataset.photo;
    if (!_photoUrls[id]) {
      const rec = await DB.get('photos', id);
      if (!rec) continue;
      _photoUrls[id] = URL.createObjectURL(rec.blob);
    }
    img.src = _photoUrls[id];
  }
}

function viewPhoto(id) {
  const inForm = S.tab === 'add' && S.draft?.photoIds.includes(id);
  openModal(`
    <img class="photofull" data-photo="${id}" alt="Fiş">
    ${inForm ? `<button class="danger wide" data-act="photoRemove" data-id="${id}">Fotoğrafı kaldır</button>` : ''}
    <button class="ghost wide" data-act="close">Kapat</button>`);
  hydratePhotos();
}

// Bağlı olmayan fotoğrafları temizle (kaldırılan, ya da kaydedilmeden vazgeçilen formlardan kalanlar)
async function cleanupPhotos() {
  const used = new Set(S.transactions.flatMap(t => t.photoIds || []));
  for (const id of await DB.keys('photos')) if (!used.has(id)) await DB.del('photos', id);
}

// ---------- Yedek ----------
const blobToDataURL = (blob) => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
});
async function photosForBackup() {
  const out = [];
  for (const p of await DB.all('photos')) out.push({ id: p.id, createdAt: p.createdAt, data: await blobToDataURL(p.blob) });
  return out;
}
async function photosFromBackup(list) {
  const out = [];
  for (const p of list) out.push({ id: p.id, createdAt: p.createdAt, blob: await (await fetch(p.data)).blob() });
  return out;
}

// ---------- Olaylar ----------
Object.assign(actions, {
  photoView: (el) => viewPhoto(el.dataset.id),
  photoRemove: (el) => {
    S.draft.photoIds = S.draft.photoIds.filter(x => x !== el.dataset.id);
    closeModal(); render();
  },
});
