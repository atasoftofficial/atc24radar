# V10 Derin Güvenlik Taraması 1 — Kanıt

Tarih: 2026-12-21
Kapsam: `public/`, `inc/`, `tools/`, `desktop/src/`, `.htaccess`, router (`tools/dev-router.php`; kökte `router.php` yok).
Yöntem: Statik inceleme + izole PHP dev sunucusunda (`php -S 127.0.0.1:8139 tools/dev-router.php`) geçici SQLite kopyası, ek QA kullanıcıları, geçici admin credential dosyası ve izole flightboard dosyalarıyla canlı HTTP saldırıları.

Canlı güvenlik testi: `tools/verify-security-v10-http.mjs`
- Önce: 46 kontrol
- Sonra: **79 kontrol** (+33), hepsi PASS.

## Bulgular

| # | Bulgu | Yer | Nasıl sömürülür | Şiddet | Yama |
|---|-------|-----|-----------------|--------|------|
| 1 | Başka kullanıcının replay edit'ini ezme/silme/aralık genişletme | `inc/replay-extras.php` → `atasoft_replay_save_edit` | Oturumlu herhangi bir kullanıcı, aynı callsign ve kesişen zaman aralığı için `action=edit` POST'u ile başkasının `edited_callsign`/irtifa değerini değiştirebiliyor, `action=delete` ile silebiliyor veya geniş aralıkla override edebiliyordu. | Yüksek | Aynı callsign + kesişen aralıkta `edited_by <> $userId` satır varsa `403 edit_forbidden`. Kontrol ve yazma tek `BEGIN IMMEDIATE` SQLite transaction'ında (TOCTOU yarışı kapatıldı). |
| 2 | Flightboard yazma uçlarında CSRF tokeni ve same-origin zorunlu değil | `flightboard.php` POST | Oturum çerezi olan tarayıcıda üçüncü taraf sayfa veya Origin/Referer'sız istek `fields`/`action` göndererek board kaydını değiştirebiliyordu; doğrudan curl ile CSRF başlığı olmadan `200 ok:true` dönüyordu. | Yüksek | `atasoft_auth_same_origin()` koşulsuz zorunlu (`403 forbidden_origin`) + `X-ATASOFT-CSRF` / `csrf` doğrulaması (`403 csrf_failed`). Web istemcisi `src/flightBoard.js` (`boardCsrf()` + header; flush `keepalive` fetch) ve desktop `desktop/src/client.cpp` (`updateFlightBoard` `fetchCsrf()` + header) güncellendi. |
| 3 | `desktop-auth.php`, `api/playground.php`, `verify.php` POST'larında same-origin kontrolü yok | İlgili dosyalar | Yabancı Origin'den, geçerli CSRF tokeni biliniyorsa POST kabul ediliyordu. `desktop-auth.php`'de yabancı Origin + geçerli CSRF ile cihaz yetkilendirme akışı `200` döndü ve pair authorized oldu; playground/verify POST'ları da Origin kontrolü olmadan işleniyordu. | Orta | POST işleminden önce `atasoft_auth_same_origin()`; başarısızsa `403`. |

### Yama öncesi / sonrası canlı kanıt

İlk canlı koşu (yama öncesi): **FAIL (13) of 78**. Kalan hatalar test fixture'ındaki admin hash tırnaklama ve desktop state/challenge uzunluğuydu; kod açığı değildi. Kritik gözlemler:

- Replay edit (saldırgan `qa-security-2`, sahip `qa-runtime-1`):
  - Önce: yabancı overwrite `200 ok:true`; yabancı delete `200 deleted:true`; yabancı overlap `200` → owner değeri `OVERLAP`/`500` oldu.
  - Sonra: üç saldırı da `403 edit_forbidden`; sahip değeri `QAR202`/`50000` korunuyor; sahip kendi güncellemesini `200` yapıyor.
- Flightboard:
  - Önce: CSRF başlığı yok `200 ok:true`; Origin/Referer yok `200 ok:true`.
  - Sonra: CSRF yok `403 csrf_failed`; Origin yok `403 forbidden_origin`; yabancı Origin `403`; geçerli Origin + CSRF `200 ok:true`.
- Desktop auth:
  - Önce: yabancı Origin POST `200` ve cihaz yetkilendirildi.
  - Sonra: yabancı Origin `403`, deep link (`atc24radar://auth?code=`) yok; geçerli Origin + CSRF `200` ve deep link üretiliyor.
- Playground / verify / desktop-auth yabancı Origin: sonra `403`; geçerli istekler çalışıyor.

## Taranan diğer alanlar (bulgu yok / kapatıldı)

- Yetki yükseltme: normal oturum çerezi ve `/api` tokeni admin panelini açmıyor, `maintenance_save` kabul edilmiyor, maintenance dosyası oluşmuyor.
- Oturum sabitleme: login öncesi verilen sahte `PHPSESSID` ve sahte custom token reddediliyor; admin login `session_regenerate_id(true)` ile yeni kimlik veriyor, yeni çerez paneli açıyor; logout sonrası token `401`.
- Oturum çerezi özellikleri: `HttpOnly`, `Secure`, `SameSite=Lax` (HTTPS/X-Forwarded-Proto altında) admin ve custom oturumda doğrulandı.
- CSRF: replay edit, logout, flightboard, chat/track/emergency/account uçlarında token yok/yanlış token reddi doğrulandı.
- Ters Origin: replay, flightboard, playground, verify, desktop-auth uçlarında `403`.
- Büyük gövde / dosya yükleme: 1.1 MB JSON `413`; 1.1 MB multipart büyük dosya reddedildi, dosya yazılmadı; `../../public/qa-special-ü.php` gibi özel karakter/traversal içeren ad dosyaya dönüşmedi. Kodda `move_uploaded_file` tabanlı yükleme ucu yok.
- ID tahmini/IDOR: `api/my-apps?app=<ardışık id>` başka kullanıcının özel uygulamasını göstermiyor; sahibi görebiliyor.
- Yol geçişi: `inc/`, `storage/`, `tools/` ve `..` varyantları router tarafından kapalı; private path testleri geçiyor.
- SQL enjeksiyonu: yeni uçlarda kullanıcı girdisi parametreli sorgularla işleniyor; canlı replay/login testleri enjeksiyon denemelerini reddediyor.
- XSS: replay callsign HTML'i reddediyor; çıktılar kaçışlanıyor; canlı probe'larda script yansımıyor.
- SSRF: `Domains.php` loopback/private/IP reddi, public IP sabitleme, HTTPS zorunluluğu ve redirect kapalılığı ile incelendi; canlı dış DNS doğrulaması bu taramada çalıştırılmadı.
- Yarış koşulu: replay edit sahiplik kontrolü artık yazma kilidi altında; mevcut replay/emergency/rate-limit benzersizlik ve `ON CONFLICT` kullanımları korunuyor.
- `.htaccess` ve `tools/dev-router.php`: hassas dosya/klasör erişim reddi ve PHP yönlendirme kuralları incelendi; ek açık bulunmadı.

## Tur sonu tam kontrol

- `tools/verify-*.mjs`: **109 dosya PASS, 0 FAIL**
- `php tools/verify-replay-v10.php`: **PASS**
- `desktop/tests/run-parity-tests.ps1`: **95 checks, 0 failure**
- `desktop/build.ps1 -Target all`: **rc=0**, `ATC24Uninstaller.exe` dahil tüm hedefler derlendi
- `npm`/web build etkilenmedi; `verify-amendment-rule.mjs` PASS.

## Skorlar

- SPEC: **9/10**
- DESIGN: **9/10**
- CORRECTNESS: **9/10**
- QUALITY: **9/10**
