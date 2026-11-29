# ATASOFT ATC24 Radar — uluslararası erişim ve WAF denetim raporu

**Sürüm:** v7.0.2.2
**Tarih:** 22 Kasım 2026
**Kapsam:** Dünyanın herhangi bir ülkesinden gelen isteklerin IP çözümlemesi, IPv6, saat dilimi, gecikme, VPN/CGNAT ve oturum davranışı.

---

## 1. Özet

Evet — diğer ülkelerden gelen isteklerin tamamı denetlendi. Üç katman ayrı ayrı kontrol edildi:

1. **Gerçek istemci kimliği:** Cloudflare'in resmi 22 bloğu birebir doğrulandı; doğrudan gelen bir ziyaretçi `CF-Connecting-IP` uydurarak bütçe seçemiyor.
2. **IPv6:** Tek tek adres yerine **/64** bazında sayıma geçildi; mobil/ISP müşterisinin adres değiştirerek limit veya ban atlatması engellendi.
3. **Zaman ve gecikme:** Tüm arşiv/status saatleri UTC; canlı replay örnekleri artık **sunucu saatiyle** damgalanıyor. 600 ms RTT'de bile sekme başına eşzamanlı istek sayısı tarayıcı sınırının altında.

Ülke bazlı engelleme yok; hiçbir ülke veya bölge bloklanmıyor.

---

## 2. İstemci IP'si — Cloudflare ve doğrudan erişim

| Kontrol | Sonuç |
|---|---|
| Güvenilen proxy listesi | Cloudflare'in resmi listesiyle **birebir aynı**: 15 IPv4 + 7 IPv6 = 22 blok |
| Liste kaynağı | `cloudflare.com/ips`, `cloudflare.com/ips-v4`, `ips-v6`, resmi API — 22 Kasım 2026'da karşılaştırıldı |
| `CF-Connecting-IP` ne zaman okunur? | Yalnızca TCP peer'i güvenilen proxy listesindeyse |
| Doğrudan istemci header uydurabilir mi? | Hayır; proxy değilse header tamamen yok sayılır |
| `X-Forwarded-For` | Sağdan sola yürünür; özel/ayrılmış ve proxy adresleri atlanır |
| IPv4-mapped IPv6 (`::ffff:1.2.3.4`) | IPv4'e normalize edilir |
| Zone ID (`fe80::1%eth0`) | Temizlenir; link-local zaten reddedilir |
| Liste güncelliği | Derleme zamanında sabit; istek anında DNS/API çağrısı yok |
| Operatör genişletmesi | `ATASOFT_TRUST_CLOUDFLARE=0` ve `ATASOFT_TRUSTED_PROXIES` |

**Sonuç:** Avrupa, Amerika, Asya, Okyanusya veya Afrika — hangi Cloudflare edge'inden gelirse gelsin gerçek ziyaretçi IP'si çözülüyor; tüm ziyaretçiler tek edge IP'sinde birleşmiyor.

---

## 3. IPv6 — asıl uluslararası boşluk

### Önce (v7.0.2.1)

Limitler, ihlal sayaçları ve banlar **tam IPv6 adresi** üzerindendi.

Bir ev/mobil müşterisine genellikle bir **/64** tahsis edilir ve cihaz bu bloğun son 64 bitini serbestçe değiştirebilir:

```
2001:db8:1:2:aaaa::1   → ayrı sayaç
2001:db8:1:2:bbbb::9   → ayrı sayaç   (aynı müşteri, aynı /64)
```

Bunun iki sonucu vardı:
- Bir istemci adres değiştirerek dakikalık bütçeyi sıfırlayabiliyordu.
- 5 dakikalık ban tek adrese yazıldığı için son 64 bit değiştirilerek atlatılabiliyordu.

### Sonra (v7.0.2.2)

`atasoft_waf_ip_bucket()` eklendi:

| Adres | Bütçe/ban anahtarı |
|---|---|
| `198.51.100.20` | `198.51.100.20` (tek host) |
| `2001:db8:1:2:aaaa::1` | `2001:db8:1:2::/64` |
| `2001:db8:1:2:bbbb::9` | `2001:db8:1:2::/64` (aynı) |
| `2001:db8:1:3::1` | `2001:db8:1:3::/64` (farklı) |

Bu; global IP tavanı, auth bütçesi, ihlal sayacı, ban dosyası ve **oturumsuz** radar bütçesi için geçerli. Oturumlu kullanıcılar zaten oturum bazlı sayıldığı için aynı /64'teki iki ayrı kontrolör birbirinin bütçesini yemiyor.

---

## 4. Saat dilimi ve cihaz saati

| Konu | Davranış |
|---|---|
| Depolanan zaman | Sunucu `time()` epoch değeri |
| Arşiv/status gösterimi | UTC, sonunda `Z` (`22 Nov 22:10:16Z`) |
| Replay zaman çizelgesi | Epoch → UTC; tarayıcının saat diliminden bağımsız |
| Canlı kayıt damgası | **v7.0.2.2'den itibaren sunucu saati** |
| İstemci saati ±2 dk içindeyse | Artık kullanılmıyor; sunucu damgası esas |
| İstemci saati saatlerce yanlışsa | Kayıt yine doğru saniyeye yazılır; iz ikiye bölünmez |

**Neden değişti:** v7.0.2.1'de istemcinin gönderdiği `ts` ±120 s içinde kabul ediliyordu. Saati 30 s ileri bir cihaz, aynı uçağı diğer istemcilerden 30 s farklı saniyeye yazıyor; `(callsign, ts)` tekilliği tutmadığı için replay'de aynı uçuşun iki kaydırılmış kopyası görünüyordu. Artık örnek canlı olduğu için sunucu damgalıyor; istemci `ts` alanı uyumluluk için gönderiliyor ama saklanmıyor.

---

## 5. Gecikme — dünyanın diğer ucu

Bir radar sekmesi ≈ **5,3 istek/sn** üretir. Tarayıcının bir host'a eşzamanlı bağlantı sınırı 6'dır.

| Gidiş-dönüş (RTT) | Eşzamanlı istek (5,3 × RTT) | 6 sınırına göre |
|---|---|---|
| 100 ms (aynı bölge) | 0,53 | %9 |
| 250 ms (kıtalararası) | 1,33 | %22 |
| 400 ms (uzak) | 2,12 | %35 |
| 600 ms (uydu/çok uzak) | 3,18 | %53 |

- WAF'ın origin'de eklediği süre **0,52 ms/istek**; mesafeyle değişmez.
- `data.php` 8 s zaman aşımına sahip; 600 ms RTT'de bile normal yanıt süresi bunun çok altında.
- 600 ms RTT'de bile bağlantı havuzu dolmuyor; istekler kuyruğa takılmıyor.

---

## 6. Oturum, VPN, CGNAT ve ülke politikası

| Konu | Davranış |
|---|---|
| Oturum IP'ye bağlı mı? | Hayır; `ip_hash` yalnızca teşhis için saklanıyor |
| VPN/ağ değişimi | Oturum düşmez |
| Seyahat / farklı ülke | Oturum düşmez |
| Ülke engeli | Yok; `CF-IPCountry` okunmuyor, geo kuralı yok |
| CGNAT / kalabalık NAT | Radar bütçesi **oturum başına**; IP tavanı 7.200/dk |
| Tor / VPN çıkışı | Paylaşılan IP için 7.200/dk tavan; oturumlar ayrı sayılır |
| Edge challenge | Şablondaki `cf.threat_score > 40` kuralı isteğe bağlı; uygulanırsa yüksek risk puanlı VPN'ler challenge görebilir |

---

## 7. Bulgular

| # | Önem | Bulgu | Durum |
|---|---|---|---|
| I1 | **Yüksek** | IPv6 tek adres bazında sayılıyordu; /64 içinde adres değiştirerek bütçe sıfırlanabiliyor, ban atlatılabiliyordu. | v7.0.2.2: /64 gruplaması. |
| I2 | **Orta** | İstemci saati ±120 s içinde kabul ediliyordu; kaymış saatli cihaz aynı uçuşu ikinci bir saniyeye yazıyordu. | v7.0.2.2: sunucu damgası. |
| I3 | Bilgi | Cloudflare listesi sabit; liste değişirse yeni edge'ler tek IP gibi görünür. | 22 blok resmi listeyle birebir; operatör genişletmesi var. |
| I4 | Bilgi | 600 ms RTT'de 3,2 eşzamanlı istek; 6 sınırının altında. | Sorun yok. |
| I5 | Bilgi | Oturum IP/UA'ya bağlı değil. | Seyahat/VPN'de düşme yok. |
| I6 | Bilgi | Ülke bazlı blok yok. | Tüm ülkeler erişebilir. |

---

## 8. Doğrulama

- `php tools/verify-waf.php`: **83 kontrol, 83 PASS**.
  - IPv6 /64 gruplaması, aynı /64'te iki host'un ortak bütçesi, farklı /64'ün ayrı bütçesi, IPv4-mapped normalize, /64 ban kapsamı test edildi.
  - Sekiz sekmeli ölçülen tepe (2.244 istek/dk) gerçek sayaçla simüle edildi.
- `php -l`: `inc/waf.php`, `inc/version.php`, `inc/updates.php`, `api-replay.php` temiz.
- Cloudflare resmi listesiyle 22 blok karşılaştırıldı: birebir.
- `/update` ilk kaydı: **7.0.2.2**.

**Yapılmayan:** canlı sunucuda farklı ülkelerden gerçek istemci testi ve yükleme. Bu adım operatörde; aşağıdaki iki komutla doğrulanabilir.

```bash
curl -s https://atc24radar.atasoft.xyz/api-status | head
php tools/waf-report.php --tail=30
```

---

## 9. Kalan riskler

1. Cloudflare resmi listesi değişirse (nadiren) yeni bloklar tanınmaz; `ATASOFT_TRUSTED_PROXIES` ile eklenmeli. Çeyrek yılda bir kontrol önerilir.
2. Uydu bağlantısında (700 ms+) 6 bağlantı sınırı zorlanabilir; bu WAF değil tarayıcı/HTTP/1.1 sınırıdır.
3. Edge'de uygulanan `cf.threat_score` challenge'ı yüksek puanlı VPN kullanıcılarını etkileyebilir; origin kapısı değildir, kapatılabilir.
4. `storage/waf/` yazılamazsa WAF bilinçli olarak fail-open davranır.
