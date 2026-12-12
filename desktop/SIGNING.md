# Signing the Windows build

Chrome and Google Safe Browsing judge a Windows download by its hash, its
publisher signature and how often that exact file has been seen. The installer
is a new, self-contained EXE that downloads the app payload, so an unsigned
build can be shown as **Dangerous** or **Uncommon** even when the code is clean.
No code-signing certificate is stored in this repository.

## Release manifest signature (Ed25519)

Independent of Authenticode, every desktop release manifest is signed with an
Ed25519 key. The installer and the background updater verify that signature
with a public key compiled into the executable **before** they read a file
entry, so a compromised download host cannot pair a malicious EXE with a
correct SHA-256. The per-file SHA-256 check remains as a second gate.

The private key lives outside Git (`.keys/release-ed25519.pem`, ignored). The
public key and its `key_id` are in `desktop/src/release_key.h`.

```bash
node tools/ed25519-keygen.mjs --id atc24-2026-01   # first install only
php tools/build-desktop-release.php 8.6.0          # packages and signs
node tools/verify-release-signature.mjs           # verifies the packaged file
```

Packaging fails if the key is missing: an unsigned manifest is rejected by
every 8.6.0+ client, so it must never be published.

Back up the private key somewhere safe; losing it means the next build can
only be trusted after every installed client already knows the replacement key.

### Publishing the payload

The desktop update feed reads `storage/desktop/<version>/` directly. It does
not wait for `inc/version.php`, so the website can stay on an older build
while the Windows client moves to the new one.

1. Build the app and the three helper EXEs with the version in
   `desktop/src/common.h` set to the release version.
2. Package and sign:

   ```bash
   ATC24_RELEASE_KEY=/path/to/release-ed25519.pem \
     php tools/build-desktop-release.php 8.7.3.2
   ```

   The key can live outside the repository; only the public key in
   `desktop/src/release_key.h` ships. The script now verifies the signature
   before it exits, so a wrong key cannot be uploaded.
3. Upload the whole `storage/desktop/8.7.3.2/` folder to the web host. Keep
   the permissions so PHP can read it.
4. Check the live feed:

   ```bash
   curl -s 'https://atc24radar.atasoft.xyz/api/v24/update.php?version=8.7.2' \
     | grep -o '"version":"8.7.3.2"'
   ```

   An installed 8.7.2 client then offers 8.7.3.2 within 30 seconds. If the
   feed still names the old version, the folder is not on the host or its
   `manifest.json` is unreadable.

### Rotating the key

1. Generate the new key: `node tools/ed25519-keygen.mjs --id atc24-2027-01`.
2. Add its public key to `RELEASE_KEYS` in `desktop/src/release_key.h`; keep the
   old entry.
3. Build once with the old key, then sign the next release with
   `ATC24_RELEASE_KEY=.keys/atc24-2027-01.pem ATC24_RELEASE_KEY_ID=atc24-2027-01
   php tools/build-desktop-release.php <version>`.
4. After the new build has been installed broadly, remove the old entry and
   rebuild. An updater verifies whichever `key_id` the manifest names, so the
   overlap window never strands a client.

## What the build already does

- Every EXE gets a full `VERSIONINFO` block: CompanyName, FileDescription,
  FileVersion, ProductName, OriginalFilename.
- `-s` strips the MinGW symbols, so the installer is roughly 0.7 MB instead of
  1.6 MB and no longer looks like a packed dropper.
- The release manifest records the size and SHA-256 of every shipped file.
- `build.ps1 -SignThumbprint` signs and verifies all four EXEs when a trusted
  certificate is available.

## Get a trusted certificate

Use an OV or EV **code-signing** certificate (DigiCert, Sectigo, GlobalSign,
Certum, ...), or SignPath Foundation for an open-source project. A self-signed
certificate does not help: Chrome and Windows do not trust it.

Import the certificate into `Cert:\CurrentUser\My`, then copy its thumbprint:

```powershell
Get-ChildItem Cert:\CurrentUser\My |
  Where-Object { $_.EnhancedKeyUsageList.ObjectId.Value -contains '1.3.6.1.5.5.7.3.3' } |
  Select-Object Subject, Thumbprint, NotAfter
```

## Build a signed installer

```powershell
cd desktop
.\build.ps1 -Target all -SignThumbprint <THUMBPRINT>
Get-AuthenticodeSignature .\build\ATC24RadarInstaller.exe
```

The signature is timestamped through DigiCert, so it stays valid after the
certificate expires. Upload the signed installer from
`storage/desktop/<version>/`; never commit a `.pfx` or its password.

## Report the false positive

After the signed build is live, report the exact download URL and SHA-256:

- Google Safe Browsing: https://safebrowsing.google.com/safebrowsing/report_error/
- Chrome download warning: use "Send to Google Safe Browsing" on the blocked
  download, or the form above.
- Microsoft: https://www.microsoft.com/en-us/wdsi/filesubmission

Include "false positive", the product name, the download URL, the SHA-256 from
`storage/desktop/<version>/manifest.json`, and a short note that the installer
only installs this application. Do not ask users to bypass a **Dangerous**
warning until the file has been reviewed.

Signing is necessary but not instant: Chrome reputation also depends on the
same signed file being downloaded over time.
