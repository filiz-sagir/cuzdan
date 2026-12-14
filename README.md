# Cüzdan — kişisel gelir/gider uygulaması

iPhone'da ana ekrana eklenen bir web uygulaması (PWA). **Veriler yalnızca telefonda** durur
(Safari'nin uygulama deposu / IndexedDB). İnternet olmadan da çalışır.

## Dosyalar
| Dosya | Ne işe yarar |
|---|---|
| `index.html` | Sayfa iskeleti, alt sekmeler |
| `style.css` | Görünüm; renkler en üstteki `:root` içinde |
| `js/app.js` | Uygulamanın tamamı (bölümler dosyanın başında listeli) |
| `js/import.js` | Kredi kartı ekstresi okuma, eşleştirme ve onay ekranı |
| `js/db.js` | Telefondaki veritabanı (IndexedDB) |
| `sw.js` | Çevrimdışı çalışma |
| `vendor/xlsx.full.min.js` | Excel dosyası üreten kütüphane (SheetJS) |
| `vendor/pdfjs/` | PDF'i telefonda metne çeviren kütüphane (pdf.js) |

Sık yapılacak değişiklikler:
- Varsayılan kategoriler / ödeme türleri → `app.js` › `DEFAULT_CATEGORIES`, `DEFAULT_PAYMENTS`
  (yalnızca ilk açılışta yüklenir; sonrası uygulamadaki **Ayarlar**'dan yönetilir)
- Excel sayfaları → `app.js` › `buildWorkbook`
- Rapor ekranı → `app.js` › `viewReport`

## Veri modeli
- **Kayıt**: tarih, tür (gider/gelir), tutar, ödeme türü, kategoriler (birden fazla), kişiler (birden fazla),
  notum, ekstre açıklaması (bankanın gösterdiği firma adı), kaynak
- **Kişi**: harcamanın kimin için yapıldığı; kategoriden bağımsız ("Kişisel bakım" + "Filiz").
  Kişi Özeti'nde birden fazla kişili kayıt kişiler arasında eşit bölünür; kişisiz kayıt "Ortak" sayılır.
  Kişi adları kodda değil, uygulamada (Ayarlar › Kişiler) tutulur.
- **Kategori**: ad, üst kategori (sınırsız alt seviye), gizli mi. Kayıtlar kategoriyi ID ile tuttuğu
  için ad değiştirmek / taşımak eski kayıtları bozmaz.
- Birden fazla kategori seçilen kayıtta toplamlar **ilk seçilen** kategoriye yazılır
  (Excel'de "Ek Kategori" sütunlarında diğerleri görünür).

## Ekstre yükleme
Kayıtlar veya Ayarlar › "Kredi kartı ekstresi yükle". PDF telefonda okunur, hiçbir yere gönderilmez.
- **Eşleşme:** aynı ödeme türü + aynı tutar + tarih farkı en fazla 3 gün (`MATCH_DAYS`).
  Aynı tutarda birden fazla aday varsa onay ekranında seçtirilir.
- **Onay ekranı:** Eşleşenler · Ekstrede var sende yok · Taksitler · Sende var ekstrede yok.
  Hiçbir şey onaylanmadan değişmez.
- **Durum:** Elle girildi / Ekstre ile doğrulandı / Ekstreden eklendi (kayıttaki `stmt` alanı).
  Her ekstre satırının sabit bir anahtarı olduğu için aynı ekstre iki kez yüklense de kayıt çiftlenmez.
- **İade:** eksi tutarlı gider olarak eklenir; o kategorinin harcamasını düşürür.
- **Taksit:** ekstre tarihiyle, o ay ödenen taksit tutarı kadar eklenir. Alışverişin tamamını
  kendin girdiysen taksit işaretsiz gelir (çift sayılmasın).
- **Öğrenme:** ekstre açıklaması olan bir kayda kategori verdikçe "firma → kategori/kişi" kuralı
  öğrenilir (`S.meta.rules`), sonraki ekstrelerde önerilir.
- **Yeni banka:** `import.js` › `PARSERS` listesine okuyucu ekle (`detect` + `parse`).

## Excel çıktısı
Sayfalar: İşlemler · Aylık Özet · Kategori Özeti · Alt Kategori Özeti · Kişi Özeti · Ödeme Türü Özeti.
iPhone'da paylaşım menüsü açılır: AirDrop, Mail, WhatsApp, "Dosyalar'a Kaydet"…

## Yedek
Veri sadece telefonda olduğu için **Ayarlar › Yedek al** ile düzenli `.json` yedeği alın.
Uygulama 14 günde bir hatırlatır. Uygulamayı ana ekrandan silmek verileri de siler.

## Bilgisayarda deneme
```
python3 -m http.server 8000   # sonra http://localhost:8000
```
