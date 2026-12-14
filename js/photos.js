// =====================================================================
//  photos.js — Fiş / fotoğraf ekleme
//  Fotoğraflar küçültülüp (en fazla 1600 px, JPEG) sadece telefonda, 'photos' deposunda tutulur.
//  Kayıt yalnızca fotoğrafın kimliğini (photoIds) saklar.
//  Hiçbir kayda bağlı olmayan fotoğraflar uygulama açılışında silinir.
// =====================================================================
'use strict';

const PHOTO_MAX = 1600;     // uzun kenar (px)
const PHOTO_QUALITY = 0.75; // JPEG kalitesi
const _photoUrls = {};      // id → ekranda göstermek için geçici adres

async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const s = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(b => res(b || file), 'image/jpeg', PHOTO_QUALITY));
  } catch (e) {
    return file; // okunamazsa olduğu gibi sakla
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Ekle ekranındaki küçük resimler + "fotoğraf ekle" düğmesi
function photoPicker(ids) {
  return `<div class="thumbs">
    ${ids.map(id => `<img class="thumb" data-photo="${id}" data-act="photoView" data-id="${id}" alt="Fiş">`).join('')}
    <label class="thumbadd" title="Fotoğraf çek / seç">📷<span>Ekle</span>
      <input type="file" id="photoFile" accept="image/*" hidden></label>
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

async function addPhoto(file) {
  readDraftInputs();
  toast('Fotoğraf ekleniyor…');
  const blob = await compressImage(file);
  const id = uid();
  await DB.put('photos', { id, blob, createdAt: new Date().toISOString() });
  S.draft.photoIds.push(id);
  render();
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
document.addEventListener('change', (e) => {
  if (e.target.id === 'photoFile' && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; addPhoto(f); }
});
