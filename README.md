# Cüzdan — kişisel gelir/gider uygulaması

iPhone'da ana ekrana eklenen bir web uygulaması (PWA). **Veriler yalnızca telefonda** durur
(Safari'nin uygulama deposu / IndexedDB). İnternet olmadan da çalışır.

## Dosyalar
| Dosya | Ne işe yarar |
|---|---|
| `index.html` | Sayfa iskeleti, alt sekmeler |
| `style.css` | Görünüm; renkler en üstteki `:root` içinde |
| `js/app.js` | Uygulamanın tamamı (bölümler dosyanın başında listeli) |
| `js/receipt.js` | Fiş okutma: fotoğraftan tutar/tarih/firma (telefonda, fotoğraf saklanmaz) |
| `js/photos.js` | Önceki sürümde kayıtlara eklenmiş fotoğrafları gösterir (yeni fotoğraf saklanmaz) |
| `js/import.js` | Kredi kartı ekstresi okuma, eşleştirme ve onay ekranı |
| `js/db.js` | Telefondaki veritabanı (IndexedDB) |
| `sw.js` | Çevrimdışı çalışma |
| `vendor/xlsx.full.min.js` | Excel dosyası üreten kütüphane (SheetJS) |
| `vendor/tesseract/` | Telefonda yazı tanıma (Tesseract.js + Türkçe dil verisi) |
| `vendor/pdfjs/` | PDF'i telefonda metne çeviren kütüphane (pdf.js) |

Sık yapılacak değişiklikler:
- Varsayılan kategoriler / ödeme türleri → `app.js` › `DEFAULT_CATEGORIES`, `DEFAULT_PAYMENTS`
  (yalnızca ilk açılışta yüklenir; sonrası uygulamadaki **Ayarlar**'dan yönetilir)
- Excel sayfaları → `app.js` › `buildWorkbook`
- Rapor ekranı → `app.js` › `viewReport`

## Veri modeli
- **Kayıt türleri:** Gider, Gelir, **Transfer**. Transfer bir hesaptan diğerine para aktarımıdır
  (banka → nakit, banka → kredi kartı). Gelir/gider toplamlarına girmez, sadece bakiyeleri değiştirir.
  **Kredi kartı borcu ödemesi = banka hesabından karta transfer.** (Karttaki harcamalar zaten gider
  sayıldığı için ödemeyi de gider saymak aynı parayı iki kez saymak olurdu.)
- **Hesap** (ödeme türü): tür (nakit / banka / kredi kartı) ve başlangıç bakiyesi.
  Bakiye = başlangıç + gelirler − giderler ± transferler. Kartta eksi bakiye = borç.
- **Fiş okutma:** Ekle › tutar kutusundaki tarama simgesi. Fotoğraf telefonda yazıya çevrilir; tutar (önce TOPLAM satırı,
  yoksa en büyük * tutar), tarih ve firma adı ("Ekstre açıklaması"na) forma aktarılır, sonra fotoğraf atılır — hiçbir yerde
  saklanmaz, hiçbir yere gönderilmez. Firma adı daha önce bir kategoriyle kaydedildiyse kategori de önerilir.
  Okuma kuralları: `receipt.js` › `parseReceipt`.
  - Okumadan önce fotoğraftaki fiş (en parlak kâğıt bölgesi) kırpılır; arka plan yazı sanılmasın.
  - İki aşamalı okuma: normal okuma (tutar, firma); tarih veya kart eksikse seyrek metin modunda
    ikinci okuma (bükük/eğri fişlerde tarih ve kart numarasını daha iyi yakalar).
  - **Kart tanıma:** slipteki kart numarasının son 4 hanesi hangi hesaba tanımlıysa o seçilir
    (POS cihazının bankası önemli değil). Son 4 haneler Ayarlar › Hesaplar'dan girilir ya da
    ekstre yüklenince ekstredeki kart numaralarından (sanal kartlar dahil) otomatik öğrenilir.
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
Hareketler veya Ayarlar › "Kredi kartı ekstresi yükle". PDF telefonda okunur, hiçbir yere gönderilmez.
- Tanınan dosyalar: **Enpara** ve **Kuveyt Türk** kredi kartı ekstreleri, **Enpara hesap hareketleri**. Dövizli işlemlerde yabancı tutar açıklamanın sonuna eklenir (ör. "· 199.00 Danish Krone").
- Eşleşen kaydın "Ekstre açıklaması" bankanın yazdığı metinle güncellenir (fişten gelen firma adının yerine).
- **Eşleşme:** aynı ödeme türü + aynı tutar + tarih farkı en fazla 3 gün (`MATCH_DAYS`).
  Aynı tutarda birden fazla aday varsa onay ekranında seçtirilir.
- **Onay ekranı:** Eşleşenler · Ekstrede var sende yok · Taksitler · Sende var ekstrede yok.
  Hiçbir şey onaylanmadan değişmez.
- **Durum:** Elle girildi / Ekstre ile doğrulandı / Ekstreden eklendi (kayıttaki `stmt` alanı).
  Listede işaretler: turuncu **F** fişten okundu (`fromReceipt`) · mor **E** ekstreden eklendi · yeşil ✓ ekstreyle eşleşti. Formdaki F işaretine dokununca okunan ham metin görünür.
  Her ekstre satırının sabit bir anahtarı olduğu için aynı ekstre iki kez yüklense de kayıt çiftlenmez.
- **İade:** eksi tutarlı gider olarak saklanır; o kategorinin harcamasını düşürür. Elle girerken Gider seçip tutar kutusunun solundaki ↩ İade düğmesine dokun. Listede turkuaz ↩ +tutar olarak görünür.
- **Kart borcu ödemesi:** ekstredeki "Ödeme - …" satırları transfer olarak eklenir (ya da elle girdiğin
  transferle eşleşir). Böylece ekstre sonrası uygulamadaki kart borcu, bankanın ekstre borcuyla aynı olur.
- **Taksit:** ekstre tarihiyle, o ay ödenen taksit tutarı kadar eklenir. Alışverişin tamamını
  kendin girdiysen taksit işaretsiz gelir (çift sayılmasın).
- **Öğrenme:** ekstre açıklaması olan bir kayda kategori verdikçe "firma → kategori/kişi" kuralı
  öğrenilir (`S.meta.rules`), sonraki ekstrelerde önerilir.
- **Yeni banka:** `import.js` › `PARSERS` listesine okuyucu ekle (`detect` + `parse`).

## Excel çıktısı
Sayfalar: İşlemler · Aylık Özet · Kategori Özeti · Alt Kategori Özeti · Kişi Özeti · Ödeme Türü Özeti · Hesaplar.
Hareketler ekranındaki filtreli liste de ayrıca Excel'e gönderilebilir.
iPhone'da paylaşım menüsü açılır: AirDrop, Mail, WhatsApp, "Dosyalar'a Kaydet"…

## Yedek
Veri sadece telefonda olduğu için **Ayarlar › Yedek al** ile düzenli `.json` yedeği alın.
Uygulama 14 günde bir hatırlatır. Uygulamayı ana ekrandan silmek verileri de siler.

## Bilgisayarda deneme
```
python3 -m http.server 8000   # sonra http://localhost:8000
```

## Bakiye tutmuyorsa

Geçmişe "fark gideri" yazılmaz (raporları bozar). Bunun yerine hesabın başlangıç bakiyesi kaydırılır:

- **Ekstreyle:** Ekstre yüklerken "Kart Borcunu Ekstreyle Eşitle" işaretliyse, ekstre tarihindeki borç ekstredeki borca eşitlenir. Sonraki ekstreye kalan harcamalar hesaba katılmaz. Aynı ekstreyi tekrar yüklemek de eşitler.
- **Elle:** Ayarlar › Hesaplar › ✎ › Bakiyeyi Eşitle. Gerçek borcu/bakiyeyi ve tarihini yaz.

## Fişi kalemlere bölme

Her kayıt tek kategori seçer. Bir fiş farklı kategorilere aitse Ekle › Kategori › **Böl**: her kalem için tutar, kategori ve kişi seçilir; son kalem toplamdan kalanı alır.
Kayıt tek kalır (`splits` alanında kalemler), ekstre/slip eşleşmesi toplam tutarla yapılır. Raporlar ve Excel kalem bazında hesaplar; Excel'de her kalem ayrı satırdır ("Kalem" 1/3, "Kayıt Tutarı" sütunlarıyla).

## Bütçe

`js/budget.js`. Bütçe sekmesi (Rapor ayrı sekme) › Düzenle: her kategoriye (alt kategoriler dahil) aylık tutar; her ay aynen geçerli.
Kategorinin bütçesi = kendi tutarı + alt kategorilerinin bütçeleri. Bütçesiz alt kategorinin harcaması üst kategorinin bütçesinden sayılır.
Çubuk: yeşil < %80 ≤ turuncu ≤ %100 < kırmızı; dikey çizgi ayın ne kadarının geçtiğini gösterir. Excel'de "Bütçe" sayfası.
Bütçeler `meta.budgets` içinde ({ kategoriId: tutar }), yedeğe dahil.

## Hesap Dışı

Hazır gelen "Hesap Dışı" hesabı (tür `dis`): girilen gelir/gider raporlara, bütçeye ve Excel'e sayılır ama hiçbir bakiyeye yansımaz. Örn. eşin maaşı: Gelir › Maaş › Hesap Dışı, kişi seçilir. Eşin sana para gönderirse Transfer: Hesap Dışı → Banka.
Toplam kutularında Hesap Dışı payı küçük not olarak görünür; raporda "Kişiye Göre Gelir" var. Ekstre yüklemede ve varsayılan hesap olarak seçilmez.

## Kart son ödeme

`js/cards.js`. Ayarlar › Hesaplar › kart › ✎: Hesap Kesim Günü ve Son Ödeme Günü. O dönemin ekstresi yüklendiyse borç ekstreden alınır (`meta.stmtDebts`). Uyarıya dokununca tutarın dökümü açılır (borç, ödemeler, kalan; ekstreyle eşleşmemiş harcamalar).
Dönem borcu = hesap kesim günündeki borç − o günden sonra karta yapılan ödemeler. Son ödemeye ≤ 5 gün kala (ya da 7 güne kadar geçmişse) Ekle ekranının üstünde uyarı; "Öde ›" bankadan karta transfer formunu tutarıyla açar. Hesap listelerinde kartın altında "Son Ödeme … · tutar" yazar.

## Net Varlık

Rapor › Hesaplar'ın üstünde Varlık / Borç / Net Varlık görünür (güncel bakiyelerle). Eksi bakiyeler borç sayılır, Hesap Dışı hesaplar sayılmaz. Bir hesabı (ör. yatırım) toplamın dışında tutmak için hesap ayarında **Varlığa Dahil Etme**'yi işaretle: bakiyesi tutulmaya ve hareketleri kategorilere göre raporlanmaya devam eder, yalnızca Net Varlık'a girmez; ayrıca "Hariç" olarak gösterilir.

## Tekrar ve Taksit (↻)
Ekle ekranında tutarın yanındaki **↻** ile açılır (Tek Sefer · Tekrarla · Taksit); dokunulmazsa form değişmez.
- **Taksit** (sadece kredi kartı gideri): toplam tutar ve taksit sayısı girilir, her ay için ayrı kayıt açılır ("Taksit 2/6"). Kuruş farkı ilk taksite eklenir. İleri tarihli taksitler bakiyeye günü gelince yansır. Ekstre yüklenince bankanın taksit satırı, taksit numarasına göre bu kayıtla eşleşir. Silerken "Sadece Bu Taksit" ya da "Tüm Taksitler" seçilir.
- **Tekrarla** (Her Hafta / Her Ay / Her Yıl): kayıt bir kez girilir; sonraki tarih kaydın tarihinden hesaplanır (hafta: 7 gün sonra, ay: ayın aynı günü, yıl: aynı gün ve ay). Kendiliğinden kayıt açılmaz; günü gelince Ekle ekranının üstünde sorulur (Kaydet, ya da dokunup tutarı değiştir / Bu Sefer Atla). Gecikenler sırayla sorulur.
- **Ayarlar › Tekrarlayanlar** (yalnızca tekrarlayan kayıt varsa görünür): Gider / Gelir / Transfer ayrı bölümlerde, en yakın tarihli üstte; başlıkta aylık karşılık toplamı (haftalık ×52/12, yıllık /12). Satıra dokununca periyot, sonraki tarih, tutar, hesap, kategori ve not değiştirilir ya da tekrar bitirilir. Değişiklik sonraki kayıtlara uygulanır, girilmiş kayıtlar değişmez. Kaydın güncelleme ekranındaki "↻ …" satırı da bu pencereyi açar.
- Hesap bakiyeleri bugüne kadarki kayıtlarla hesaplanır.

Geri dönüş noktası: bu özellikten önceki sürüm `f4326d7` kaydı.

## Rapor
Rapor'daki çubuklara (kategori, kişi, ödeme türü) dokununca o ayın hareketleri o seçimle filtreli açılır.

## Sıralama
Kategoriler (ana ve alt kategoriler ayrı ayrı) ve kişiler alfabetik; "Diğer…" ile başlayanlar en sonda. Hesaplar türe göre (Nakit, Banka, Kart, Hesap Dışı), tür içinde alfabetik. Filtredeki kategori listesi Gider ve Gelir başlıkları altında.

## Hesap hareketleri
Aynı "Ekstre Yükle" butonuyla bankanın hesap hareketleri PDF'i de yüklenir (şu an Enpara). Her hareket uygulamadaki kayıtlarla eşleştirilir (aynı tutar, ±3 gün; gider, gelir ve transferler). Eşleşmeyenler için tür önerilir: çıkış → Gider, giriş → Gelir, kredi kartı ödemesi → Transfer (kart açıklamadan tahmin edilir, belli değilse seçilir). Kategori ve transfer hedefi öğrenilir. Karttan gelen kart ödemesi transferi, hesap hareketindeki aynı ödemeyle eşleşir; iki kez sayılmaz. "Bakiyeyi Eşitle" hesabı dosyadaki son bakiyeye eşitler. Uzun açıklamalar birden fazla satıra bölünmüşse birleştirilir.
