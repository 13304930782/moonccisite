param([string]$Server = 'root@182.92.179.81')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$release = Get-Content -LiteralPath (Join-Path $projectRoot '.cache/offline-release.json') -Raw | ConvertFrom-Json
$packagePath = $release.package
$packageName = Split-Path $packagePath -Leaf
if ($packageName -notmatch '^mooncci-(frontend|admin-lists|social-login|account-settings|article-drafts)-[0-9a-f]{12}\.tar\.gz$') { throw 'Invalid release filename' }
$checksumPath = "$packagePath.sha256"
if ((Get-FileHash -LiteralPath $packagePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $release.sha256) { throw 'Package checksum mismatch' }
$checksumText = [IO.File]::ReadAllText($checksumPath)
if ($checksumText.Contains("`r") -or $checksumText -ne "$($release.sha256)  $packageName`n") { throw 'Invalid checksum file or CRLF detected' }
& scp -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 $packagePath $checksumPath "${Server}:/www/backup/"
if ($LASTEXITCODE -ne 0) { throw 'Upload failed; do not deploy the partial file' }
$directoryName = $packageName -replace '\.tar\.gz$', ''
Write-Host 'Upload complete. Run these commands in the server SSH window:'
Write-Host @"
bash <<'BASH'
set -eu
cd /www/backup
sha256sum --strict -c $packageName.sha256
package_dir=`$(mktemp -d /www/backup/$directoryName.XXXXXX)
tar -xzf $packageName -C "`$package_dir"
nohup bash "`$package_dir/deploy.sh" > "`$package_dir.log" 2>&1 < /dev/null &
printf 'Package: %s\nLog: %s\n' "`$package_dir" "`$package_dir.log"
BASH
"@
Write-Host 'Replace PACKAGE_DIR and BACKUP_DIR with the values reported by the commands and deploy log.'
Write-Host 'tail -n 40 PACKAGE_DIR.log'
Write-Host '/opt/mooncci-node-v24.20.0/bin/node PACKAGE_DIR/verify-live.mjs https://moooncci.cn'
if ($packageName -match '^mooncci-frontend-') {
    Write-Host 'To roll back the active frontend release after confirming a failure:'
    Write-Host 'nohup bash PACKAGE_DIR/deploy.sh --rollback BACKUP_DIR > PACKAGE_DIR.rollback.log 2>&1 < /dev/null &'
}
