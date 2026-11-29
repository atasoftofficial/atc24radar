# ATASOFT ATC24 Radar — WAF trafik denetimi ve düzeltme raporu

**Sürüm:** v7.0.2.1 (v7.0.2 WAF hotfix'in devamı)
**Tarih:** 22 Kasım 2026
**Kapsam:** `inc/waf.php` origin WAF'ı, `src/` altındaki tüm istemci istekleri, `security/cloudflare-waf.json` edge şablonu.

---

## 1. Özet

Radar, tasarımı gereği saniyede bir veri çeken bir istemci. v7.0.2 öncesi WAF bunu saldırı sandı ve sitenin kendi trafiğini 429 ile kesti; ardından gelen 5 ret 5 dakikalık IP banına dönüştü. Bu yüzden radar sürekli **STALE / RECONNECTING** gösteriyordu.

v7.0.2 kök nedeni düzeltti (oturum başına bütçe, 20 ret eşiği, radar retlerinin banlanmaması). Bu denetim ise **tüm istekleri tek tek çıkarıp** bütçeyi ölçülen trafiğe göre yeniden boyutlandırdı ve bu sırada iki gereksiz istek kaynağını daha düzeltti.

---

## 2. Yöntem

1. `src/*.js`, `index.php`, `status/index.php` ve yardımcı sayfalardaki her `fetch()` ve `setInterval()` tarandı.
2. Her isteğin periyodu ve dakikadaki adedi hesaplandı.
3. Tipik yük boyutları, mevcut önbellek şemasından ve kayıt örnek yapısından ölçüldü.
4. WAF'ın istek başına gerçek maliyeti mikro-benchmark ile ölçüldü.
5. Tek sekme, çok sekme ve aynı IP arkasındaki çok kullanıcı senaryoları bütçeyle karşılaştırıldı.

---

## 3. Radar sekmesinin istek envanteri

Bir `index.php` oturumu (tek sekme, bir istasyon seçili):

| # | İstek | Aralık | Adet/dk | Girdiği bütçe | Tipik boyut |
|---|---|---|---|---|---|
| 1 | `data.php` | 1 s | 60 | radar (oturum) | 25–75 KB (100–300 uçak) |
| 2 | `api-replay.php` POST | 1 s | 60 | radar | ~75 KB (300 örnek) |
| 3 | `atis-list.php?max_age=1` | 1 s | 60 | radar | 2–6 KB |
| 4 | `api-chat.php?scope=global` | 2 s | 30 | radar | 1–4 KB |
| 5 | `api-chat.php?scope=local` | 2 s | 30 | radar | 1–4 KB |
| 6 | `api-state.php` | 3 s | 20 | radar | < 1 KB |
| 7 | `flightboard.php` GET | 4 s | 15 | radar | 2–8 KB |
| 8 | `api-track.php` GET | 6 s | 10 | radar | < 2 KB |
| 9 | `controllers.php` | 8 s | 7,5 | radar | 2–10 KB |
| 10 | `airport-flights.php` dep+arr | 10 s | 12 (1 istasyon) | radar | 2–6 KB |
| 11 | `api-track.php` POST | 18 s | 3,3 | radar | < 1 KB |
| 12 | `api-status` | 20 s | 3 | radar | < 2 KB |
| 13 | `controllers` (radarExtras) | 30 s | 2 | radar | 2–10 KB |
| 14 | `fpl-feed.php` POST | ≥ 20 s | ≤ 3 | radar | 10–100 KB |
| 15 | `logos.php` | 60 s | 1 | radar | < 2 KB |
| 16 | `aircraft-images.php` | 60 s | 1 | radar | < 2 KB |
| 17 | `approaches.php` | değişimde | ~0 | radar | 1–3 KB |
| 18 | `index.php` (sayfa) | açılışta | 1 | global | HTML |

**Toplam: ~318 istek/dk (≈ 5,3 istek/sn) tek sekme için.**
İstasyon sayısı 3'e çıkarsa `airport-flights` 36/dk olur; toplam ~342/dk.

> Statik dosyalar (`src/*.js`, CSS, SVG, PNG) Apache tarafından servis edilir; WAF'a hiç girmez. Yalnızca `.php` istekleri sayılır.

---

## 4. Diğer sayfalar

| Sayfa | İstek | Aralık | Adet/dk | Durum |
|---|---|---|---|---|
| `follow-flight.php` | `data.php` | **250 ms** | **240** | v7.0.2.1'de 1 s'ye çekildi → 60 |
| `sky-art-maker.php` | `data.php` | **250 ms** | **240** | v7.0.2.1'de 1 s'ye çekildi → 60 |
| `atis.php` | `atis-list.php` | 1 s | 60 | değişmedi |
| `flight-planner.php` | `data.php` + `atis-list.php` | 1 s / 10 s | 66 | değişmedi |
| `status/index.php` | `api-status` | 30 s | 2 | değişmedi |
| `login/consent/admin` | form | — | düşük | auth bütçesi (30/dk IP) |

`data.php` yanıtı 1 saniyelik önbellekten geldiği için 250 ms'lik çağrıların **4'te 3'ü aynı gövdeyi** okuyordu. Görsel hiçbir şey kaybetmeden bu istekler 4 kat azaltıldı; uçak ve yönlendirme zaten 100 ms'lik HUD tick'iyle interpolasyonla hareket ediyor.

---

## 5. Sekme / kullanıcı senaryoları

Tarayıcı başına yalnızca **bir sekme** replay kaydeder (`atasoft_replay_recorder` lease). Bu yüzden N sekme maliyeti:

`N × 318 − (N − 1) × 60`

| Senaryo | İstek/dk | v7.0.2 bütçesi (1800) | v7.0.2.1 bütçesi (3600) |
|---|---|---|---|
| 1 sekme | 318 | %18 | %9 |
| 2 sekme | 576 | %32 | %16 |
| 4 sekme | 1.092 | %61 | %30 |
| 6 sekme | 1.608 | %89 | %45 |
| 8 sekme | 2.124 | **aşar** | %59 |
| 8 sekme + follow + sky-art | **2.244** | **aşar** | %62 |

Bu yüzden v7.0.2.1 radar bütçesini **3.600/dk**'ya çıkardı. Aynı IP arkasında birden fazla kontrolör (ev, ofis, CGNAT) için IP tavanı **7.200/dk**'ya çıkarıldı; v7.0.2'deki 3.600 üç kullanıcıda dolabiliyordu.

---

## 6. WAF maliyeti (ölçüm)

| İşlem | Süre |
|---|---|
| İmza taraması (`atasoft_waf_inspect`) | **2,58 µs** |
| Kimlik + bütçe seçimi | **2,19 µs** |
| Sayaç (2 dosya, flock + JSON) | **514,65 µs** |

- İstek başına toplam WAF maliyeti ≈ **0,52 ms**; neredeyse tamamı sayaç dosyaları.
- Bir radar sekmesi ≈ **164 ms WAF işi/dk** (tek çekirdeğin ~%0,27'si).
- Sayaç anahtarı oturum başına olduğu için dosya sayısı kullanıcı sayısıyla sınırlı; istek sayısıyla büyümüyor.

---

## 7. Bulgular

| # | Önem | Bulgu | Durum |
|---|---|---|---|
| F1 | **Kritik** | `write` bütçesi 40/dk, replay kaydedici 60/dk yazıyor; 5 ret → 5 dk ban. Radar kendi kendini kilitliyordu. | v7.0.2'de düzeltildi: JSON POST tek bütçeye, 20 ret eşiği, radar retleri banlanmıyor. |
| F2 | **Yüksek** | 1.800/dk bütçe 5,6 sekmede doluyor; 8 sekme + yardımcı sayfalar aşıyor. | v7.0.2.1: 3.600/dk. |
| F3 | **Yüksek** | `follow-flight` ve `sky-art` 250 ms'de bir `data.php` çağırıyor (240/dk), önbellek 1 s olduğu için 4'te 3'ü boşa. | v7.0.2.1: 1 s'ye çekildi. |
| F4 | Orta | IP tavanı 3.600/dk, aynı NAT arkasındaki 3 kullanıcıda dolabiliyor. | v7.0.2.1: 7.200/dk. |
| F5 | Bilgi | WAF maliyetinin %99'u sayaç dosyaları; istek başına 0,52 ms. | Sorun değil; ölçüldü ve raporlandı. |
| F6 | Bilgi | `fpl-feed` WAF gövde sınırı 512 KiB, sunucunun kendi sınırıyla aynı. | Tutarlı; değiştirilmedi. |
| F7 | Bilgi | `api-replay` yükü ~75 KB; 1 MiB API sınırının çok altında. | Sorun yok. |

---

## 8. Uygulanan düzeltmeler (v7.0.2.1)

### WAF bütçeleri

| Parametre | v7.0.2 | v7.0.2.1 | Not |
|---|---|---|---|
| `ATASOFT_WAF_API_LIMIT` (oturum) | 1.800/dk | **3.600/dk** | 8 sekme + yardımcı sayfalar (2.244) için 1,6× pay |
| `ATASOFT_WAF_GLOBAL_LIMIT` (IP) | 3.600/dk | **7.200/dk** | Aynı IP'de birden fazla kontrolör |
| `ATASOFT_WAF_WRITE_LIMIT` (oturum) | 600/dk | **1.200/dk** | Form yazmaları; JSON POST'lar buraya yazılmıyor |
| `ATASOFT_WAF_AUTH_LIMIT` (IP) | 30/dk | 30/dk | Değişmedi |
| Ban eşiği | 20 ret / 15 dk | 20 ret / 15 dk | Değişmedi; radar retleri sayılmıyor |

Env ile daha küçük değer verilse bile alt sınırlar (API 1.800, global 3.600, write 600) normal radar kullanımını kilitleyemez.

### İstemci

- `src/followFlight.js`: `FEED_POLL_MS` 250 → **1000 ms**.
- `src/skyArt.js`: `FEED_POLL_MS` 250 → **1000 ms**.
- Görsel davranış değişmedi: veri zaten 1 s'de bir yenileniyor, uçak 100 ms'lik tick ile interpolasyonla ilerliyor.

### Edge şablonu

`security/cloudflare-waf.json`: API 3.600/dk, yazma 1.200/dk, dinamik sayfa 7.200/dk. Auth kuralı 20/dk olarak kaldı.

---

## 9. Doğrulama

- `php -l`: değişen tüm PHP dosyaları temiz (iki klasörde).
- `php tools/verify-waf.php`: **75 kontrol, 75 PASS** (iki klasörde).
  - 8 sekme + follow + sky-art modeli (2.244 istek) gerçek sayaçla simüle edildi; hiçbiri reddedilmedi.
  - 2 dakikalık 1 Hz polling ve 2 dakikalık replay kaydı ayrı ayrı doğrulandı.
- `node --input-type=module --check`: `followFlight.js`, `skyArt.js` sözdizimi temiz.
- `security/cloudflare-waf.json` JSON olarak geçerli.
- Yerel PHP sunucusu: `/data.php` ve `/api-replay.php` WAF engeli olmadan 401 JSON döndü.
- `/update` ilk kaydı: **7.0.2.1**.

**Yapılmayan:** canlı sunucuda gerçek Discord oturumuyla uçtan uca test ve yükleme. Bu adım operatörde.

---

## 10. Kalan riskler

1. Aynı oturumda 12+ sekme açılırsa radar bütçesi yine dolabilir; bu normal kullanım değil.
2. Cloudflare edge kuralları uygulanmışsa şablonun yeni değerleriyle güncellenmeli; aksi halde edge, origin'den önce 429 üretebilir.
3. `storage/waf/` yazılabilir olmalı; sayaç dosyası açılamazsa WAF **fail-open** davranır (bilinçli tasarım).
4. Ban dosyaları WAF sürümüne bağlı (`v1.0.3`); eski sürümün banı yeni sürümde geçersiz.
