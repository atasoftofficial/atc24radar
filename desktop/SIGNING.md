# Signing the Windows build

Chrome and Google Safe Browsing judge a Windows download by its hash, its
publisher signature and how often that exact file has been seen. The installer
is a new, self-contained EXE that downloads the app payload, so an unsigned
build can be shown as **Dangerous** or **Uncommon** even when the code is clean.
No code-signing certificate is stored in this repository.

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
