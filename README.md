# FotoNot

Defter, tahta ve belge fotoğraflarındaki ya da PDF'lerdeki yazıyı okuyup düzenlenebilir metne ve PDF'e çeviren web sitesi. Üyelik ve sunucu yoktur.

Yazıları Google Gemini API'nin ücretsiz katmanı (`gemini-3.8-flash`, sınır dolunca `gemini-3.5-flash-lite`) okur. Herkes kendi API anahtarını kendi tarayıcısında girer; anahtarı asla koda yazma. Yazıya çevrilen fotoğraflar Google'a gönderilir; ücretsiz katmanda Google bunları ürünlerini geliştirmek için kullanabilir. Kalan her şey tarayıcıda kalır.

## Çalıştırma

`index.html` dosyasına çift tıkla. Kurulum gerekmez. Yazı okuma dışında her şey internetsiz çalışır.

## Yazı biçimi

Metin alanında `# ` ile başlayan satır başlık, `- ` ile başlayan satır madde, `> ` ile başlayan satır sarı not olur. `| a | b |` satırları tablo oluşturur; ilk satırın altındaki `| --- | --- |` onu başlık satırı yapar. `![açıklama](1 50% orta)` 1. şekli yarım genişlikte ortalar; fotoğraftan kesilen ve sonradan eklenen resimler aynı listededir. `#. ` numaralı madde, `---` yatay çizgi, `[sayfa sonu]` yeni sayfadır. Satır başındaki `[hiza=orta|sağ|iki]` ve `[girinti=1]` paragraf düzenini, ilk hücredeki `[tablo=tam]` tam genişlikte tabloyu, `[tablo=yan:60:40]` kenarlıksız yan yana bölümleri (sütun yüzdeleriyle) belirtir. Hücre içinde `[/]` alt satıra geçer, `![](1)` resim gösterir. Yazı biçimleri `[kalın]…[/kalın]`, `[italik]`, `[altçizgi]`, `[üstçizgi]`, `[üst]`, `[alt]`, `[vurgu]`, `[renk=#c62828]` `[boyut=16]` ve `[yazı=times]` işaretleriyle saklanır.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `js/app.js` | Arayüz: ekleme, sıralama, silme, ayarlar |
| `js/image.js` | Fotoğraf okuma, döndürme, kırpma |
| `js/import.js` | Eklenen dosyayı görüntüye çevirme; PDF'in her sayfası ayrı kart olur |
| `js/reader.js` | Fotoğraftaki yazıyı ve sayfa düzenini okuma |
| `js/fonts.js` | Yazı tiplerinin yüklenmesi |
| `js/format.js` | Yazı biçiminin kuralları |
| `js/viewer.js` | PDF sayfası görünümü, düzenleme şeridi (Giriş, Ekle, Düzen, Tablo, Resim), geri alma |
| `js/key.js` | API anahtarı penceresi |
| `js/load.js` | Büyük kütüphaneleri gerektiğinde yükleme |
| `js/crop.js` | Kırpma penceresi |
| `js/pdf.js` | PDF sayfa düzeni |
| `js/db.js` | Tarayıcı içi kayıt (IndexedDB) |
| `img/` | Logo (harfler Damion yazı tipinden (OFL) çizime dönüştürüldü) ve sekme simgesi (Enes Öz logosu) |
| `vendor/` | jsPDF 4.2.1 (PDF yazma), pdf.js 3.11.174 (PDF açma; çift tıklamayla da çalışsın diye modülsüz son sürüm) ve DejaVu Sans, Liberation, Mali fontları (Türkçe karakterler için), lisanslarıyla |

`vendor/fonts.js`, DejaVuSans ve DejaVuSans-Bold TTF dosyalarının base64 hâlidir. `vendor/font-*.js` dosyaları Liberation Sans, Serif ve Mono 2.1.5 (`arial`, `times`, `daktilo`) ile Mali'den (`elyazisi`) aynı biçimde üretildi.
