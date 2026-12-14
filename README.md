# Cüzdan — kişisel gelir/gider uygulaması

iPhone'da ana ekrana eklenen bir web uygulaması (PWA). **Veriler yalnızca telefonda** durur
(Safari'nin uygulama deposu / IndexedDB). İnternet olmadan da çalışır.

## Dosyalar
| Dosya | Ne işe yarar |
|---|---|
| `index.html` | Sayfa iskeleti, alt sekmeler |
| `style.css` | Görünüm; renkler en üstteki `:root` içinde |
| `js/app.js` | Uygulamanın tamamı (bölümler dosyanın başında listeli) |
| `js/db.js` | Telefondaki veritabanı (IndexedDB) |
| `sw.js` | Çevrimdışı çalışma |
| `vendor/xlsx.full.min.js` | Excel dosyası üreten kütüphane (SheetJS) |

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
