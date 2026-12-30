param([Parameter(Mandatory=$true)][string]$Qualification)
$ErrorActionPreference = 'Stop'
$q = Get-Content -LiteralPath $Qualification -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $q.appId.StartsWith('com.lxe.agent.updatequalification.') -or -not $q.cache.StartsWith('lxe-update-qualification-')) { throw 'Isolated qualification identity required' }
$install = [string]$q.installRoot
$cache = Join-Path $env:LOCALAPPDATA $q.cache
$vcSetup = 'resources\runtime\office\vc_redist.x64.exe'
function Assert([bool]$condition,[string]$message) { if (-not $condition) { throw $message } }
function Wait-Removed([string]$path) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while ((Test-Path -LiteralPath $path) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 200 }
    Assert (-not (Test-Path -LiteralPath $path)) "Uninstaller did not remove: $path"
}
function Install([string]$file,[bool]$update=$false,[string]$root=$install,[string]$scopeOption='') {
    Write-Host "Installing $file into $root (update=$update)"
    $arguments = '/S'
    if ($update) { $arguments += ' --updated' }
    if ($scopeOption) { $arguments += ' ' + $scopeOption }
    $arguments += ' "/D=' + $root + '"'
    $process = Start-Process -FilePath $file -ArgumentList $arguments -Wait -PassThru
    Assert ($process.ExitCode -eq 0) "Installer exit code: $($process.ExitCode)"
    if ($file -ne $q.artifacts[0]) {
        Assert (-not (Test-Path -LiteralPath (Join-Path $root $vcSetup))) "VC++ setup left in $root (update=$update)"
        Assert (Test-Path -LiteralPath (Join-Path $root 'resources\runtime\office\node_modules\@deepseek-ai\libreoffice-kit\lib\cli.js')) "Office CLI missing in $root"
    }
    Write-Host "Installed $file"
}
# The old template's Shell CopyFiles can prompt when reinstalling over its cache.
# This is a disposable fixture cache; each qualification starts from a fresh A.
if (Test-Path -LiteralPath $cache) { Remove-Item -LiteralPath $cache -Recurse -Force }
Install $q.artifacts[0]
Assert (Test-Path -LiteralPath (Join-Path $install ($q.productName + '.exe'))) 'Isolated application was not installed'
# All three installers use the same payload. The legacy template keeps the offline setup.
$oldSetup = (Get-FileHash -LiteralPath (Join-Path $install $vcSetup) -Algorithm SHA256).Hash
[IO.Directory]::CreateDirectory((Join-Path $install 'var\db')) | Out-Null
[IO.Directory]::CreateDirectory((Join-Path $install 'var\workspace')) | Out-Null
[IO.File]::WriteAllText((Join-Path $install 'var\settings.json'), '{"qualification":true}')
[IO.File]::WriteAllText((Join-Path $install 'var\workspace\data.txt'), 'must survive upgrades')
$seed = Join-Path $q.output 'seed.cjs'
[IO.File]::WriteAllText($seed, 'const {Database}=require("bun:sqlite");const db=new Database(process.argv[2],{create:true});db.exec("create table marker(value integer);insert into marker values(42)");db.close();')
& bun $seed (Join-Path $install 'var\db\agent.sqlite3')
Assert ($LASTEXITCODE -eq 0) 'SQLite fixture failed'
function Data-Hashes {
    return ((Get-ChildItem -LiteralPath (Join-Path $install 'var') -File -Recurse | Sort-Object FullName | ForEach-Object { $_.FullName + ':' + (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }) -join "`n")
}
$before = Data-Hashes
$appFile = Join-Path $install ($q.productName + '.exe')
$oldProgram = (Get-FileHash -LiteralPath $appFile -Algorithm SHA512).Hash
# The qualification builds share an Electron executable; app.asar contains the version.
$asarFile = Join-Path $install 'resources\app.asar'
$oldAsar = (Get-FileHash -LiteralPath $asarFile -Algorithm SHA512).Hash
$oldCache = (Get-FileHash -LiteralPath (Join-Path $cache 'installer.exe') -Algorithm SHA512).Hash
$locked = [IO.File]::Open($appFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
    Write-Host 'Testing replacement while the installed executable is locked'
    $failed = Start-Process -FilePath $q.artifacts[1] -ArgumentList ('/S --updated "/D=' + $install + '"') -Wait -PassThru
    Assert ($failed.ExitCode -eq 2) "Expected transactional replacement failure, received $($failed.ExitCode)"
} finally { $locked.Dispose() }
Assert ((Get-FileHash -LiteralPath $appFile -Algorithm SHA512).Hash -eq $oldProgram) 'Failed upgrade changed the old program'
Assert ((Get-FileHash -LiteralPath (Join-Path $cache 'installer.exe') -Algorithm SHA512).Hash -eq $oldCache) 'Failed upgrade replaced the old installer cache'
Assert ((Data-Hashes) -eq $before) 'Failed upgrade changed var'
function Transaction-Leftovers([string]$root) {
    $leaf = Split-Path -Leaf $root
    return @(Get-ChildItem -LiteralPath (Split-Path -Parent $root) -Directory | Where-Object { $_.Name.StartsWith($leaf + '.new-') -or $_.Name.StartsWith($leaf + '.old-') } | ForEach-Object Name)
}
$leftovers = Transaction-Leftovers $install
Assert (-not $leftovers.Count) "Failed upgrade left transaction folders: $($leftovers -join ', ')"
Write-Host 'PASS locked installed executable prevents replacement; old program, data and cache survive; staged files removed'
Write-Host 'Testing cleanup while the staged executable is locked'
$parent = Split-Path -Parent $install
$stagePrefix = (Split-Path -Leaf $install) + '.new-'
$stage = $null
$stageLock = $null
$openError = ''
$failed = Start-Process -FilePath $q.artifacts[1] -ArgumentList ('/S --updated "/D=' + $install + '"') -PassThru
try {
    $null = $failed.Handle
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    while (-not $stageLock) {
        if ($failed.HasExited) { throw "Installer exited before the stage was locked: $($failed.ExitCode)" }
        Assert ([DateTime]::UtcNow -lt $deadline) "Timed out waiting for the staged executable under $parent. $openError"
        if (-not $stage) {
            $stage = Get-ChildItem -LiteralPath $parent -Directory -Filter ($stagePrefix + '*') | Select-Object -First 1
        }
        if ($stage) {
            $stagedExe = Join-Path $stage.FullName ($q.productName + '.exe')
            if ([IO.File]::Exists($stagedExe)) {
                # 7za can finish writing; Promote cannot rename the open file.
                try { $stageLock = [IO.File]::Open($stagedExe, 'Open', 'Read', 'ReadWrite') }
                catch [IO.IOException] { $openError = $_.Exception.Message }
            }
        }
        if (-not $stageLock) { Start-Sleep -Milliseconds 50 }
    }
    # Allow time for extraction, the 180 s move retry and the 30 s cleanup retry.
    Assert ($failed.WaitForExit(600000)) 'Locked-stage installer timed out'
    Assert ($failed.ExitCode -eq 2) "Expected staged replacement failure, received $($failed.ExitCode)"
} finally {
    try {
        if (-not $failed.HasExited) { & taskkill.exe /PID $failed.Id /T /F }
    } finally {
        if ($stageLock) { $stageLock.Dispose() }
        $failed.Dispose()
    }
}
Assert ((Get-FileHash -LiteralPath $appFile -Algorithm SHA512).Hash -eq $oldProgram) 'Staged lock changed the old program'
Assert ((Get-FileHash -LiteralPath $asarFile -Algorithm SHA512).Hash -eq $oldAsar) 'Staged lock changed the old application payload'
Assert ((Get-FileHash -LiteralPath (Join-Path $install $vcSetup) -Algorithm SHA256).Hash -eq $oldSetup) 'Failed upgrade changed the old VC++ setup'
Assert ((Data-Hashes) -eq $before) 'Staged lock changed var'
$leftovers = @(Transaction-Leftovers $install)
Assert ($leftovers.Count -eq 1 -and $leftovers[0] -eq $stage.Name) "Expected only the stage to remain: $($leftovers -join ', ')"
$transactionId = $stage.Name.Substring($stagePrefix.Length)
$log = [IO.File]::ReadAllText((Join-Path $env:TEMP "lxe-update-$transactionId.log"))
Assert ($log.Contains("Could not remove $($stage.FullName): ")) "Missing stage removal error: $log"
Assert (($log -split '\r?\n') -contains "Removed $install.old-$transactionId") "Missing backup removal result: $log"
$dialogMarker = "`r`nFailure dialog: "
$markerIndex = $log.IndexOf($dialogMarker)
Assert ($markerIndex -ge 0) "Missing failure dialog: $log"
$dialog = $log.Substring($markerIndex + $dialogMarker.Length)
Assert ($dialog.Contains("Update failed (2)") -and $dialog.Contains("Could not move ${stagedExe}: ")) "Lost the Promote failure: $dialog"
Assert (($dialog -split '\r?\n') -contains $stage.FullName) "Dialog did not list the surviving stage: $dialog"
Assert (-not $dialog.Contains("$install.old-$transactionId")) "Dialog listed the removed backup: $dialog"
Remove-Item -LiteralPath $stage.FullName -Recurse -Force
Write-Host 'PASS staged lock preserves the old program and var, removes the backup and reports the remaining stage'
$occupied = $install + ' occupied'
[IO.Directory]::CreateDirectory($occupied) | Out-Null
[IO.File]::WriteAllText((Join-Path $occupied 'other-file.txt'), 'unrelated file')
$rejected = Start-Process -FilePath $q.artifacts[1] -ArgumentList ('/S --updated "/D=' + $occupied + '"') -Wait -PassThru
Assert ($rejected.ExitCode -eq 2) "Expected an unrelated folder to be rejected, received $($rejected.ExitCode)"
Assert (((Get-ChildItem -LiteralPath $occupied -Force | ForEach-Object Name) -join ',') -eq 'other-file.txt') 'Rejected install changed the unrelated folder'
$leftovers = Transaction-Leftovers $occupied
Assert (-not $leftovers.Count) "Rejected install left transaction folders: $($leftovers -join ', ')"
Remove-Item -LiteralPath $occupied -Recurse -Force
Write-Host 'PASS an unrelated nonempty folder is rejected without changes or staged files'
for ($i=1; $i -lt 3; $i++) {
    Install $q.artifacts[$i] $true
    Assert ((Data-Hashes) -eq $before) 'Database, settings or workspace changed during update'
    Assert ((Get-FileHash -LiteralPath (Join-Path $cache 'installer.exe') -Algorithm SHA512).Hash -eq (Get-FileHash -LiteralPath $q.artifacts[$i] -Algorithm SHA512).Hash) 'Installed cache does not match committed installer'
    Write-Host "PASS installed version 0.0.$($i+1), preserved var, seeded matching installer cache"
}
# Both default uninstall and legacy deletion flags must preserve data.
$uninstaller = Get-ChildItem -LiteralPath $install -Filter 'Uninstall*.exe' | Select-Object -First 1
Assert ($null -ne $uninstaller) 'Uninstaller missing'
$process = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait -PassThru
Assert ($process.ExitCode -eq 0) 'Default uninstall failed'
Wait-Removed (Join-Path $install ($q.productName + '.exe'))
Assert ((Data-Hashes) -eq $before) 'Default uninstall removed data'
Install $q.artifacts[2]
$uninstaller = Get-ChildItem -LiteralPath $install -Filter 'Uninstall*.exe' | Select-Object -First 1
$process = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S /DELETE_LXE_DATA=1' -Wait -PassThru
Assert ($process.ExitCode -eq 0) 'Uninstall with the legacy data flag failed'
Wait-Removed (Join-Path $install ($q.productName + '.exe'))
Assert ((Data-Hashes) -eq $before) 'Legacy deletion flag removed data'
function Assert-Registration([Microsoft.Win32.RegistryHive]$hive,[string]$root,[string]$version,[string]$scope) {
    # check64BitAndSetRegView selects the 64-bit view for this x64 qualification.
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Registry64)
    $locationKey = $base.OpenSubKey("Software\$appGuid")
    $uninstallKey = $base.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\Uninstall\$appGuid")
    try {
        Assert ($null -ne $locationKey -and $null -ne $uninstallKey) "Missing $hive registration for $appGuid"
        $location = $locationKey.GetValue('InstallLocation')
        $displayVersion = $uninstallKey.GetValue('DisplayVersion')
        Assert ($location -eq $root) "$hive InstallLocation is '$location', expected '$root'"
        Assert ($displayVersion -eq $version) "$hive DisplayVersion is '$displayVersion', expected '$version'"
    } finally {
        if ($locationKey) { $locationKey.Dispose() }
        if ($uninstallKey) { $uninstallKey.Dispose() }
        $base.Dispose()
    }
    $marker = Get-Content -LiteralPath (Join-Path $root 'lxe-legacy-data.ini') -Encoding Unicode
    if ($scope) { Assert ($marker -contains "scope=$scope") "Expected scope=$scope in $root" }
    else { Assert (-not ($marker -match '^scope=')) "Expected no scope record in $root" }
}
function Uninstall-CoexistingCopy([string]$root,[string]$scopeOption) {
    if (-not (Test-Path -LiteralPath $root)) { return }
    $exe = @(Get-ChildItem -LiteralPath $root -Filter 'Uninstall*.exe')
    Assert ($exe.Count -eq 1) "Expected one qualification uninstaller in $root"
    $process = Start-Process -FilePath $exe[0].FullName -ArgumentList "/S $scopeOption" -Wait -PassThru
    Assert ($process.ExitCode -eq 0) "Uninstall of $root failed: $($process.ExitCode)"
    Wait-Removed (Join-Path $root ($q.productName + '.exe'))
}
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'SKIP coexisting installs requires an elevated administrator for the HKLM installation'
} else {
    # NsisTarget uses the same UUIDv5 for APP_GUID and UNINSTALL_APP_KEY for this appId.
    $appGuid = & bun -e "import {installerMutexName} from './apps/desktop/src/main/updates/update-in-progress.ts'; console.log(installerMutexName(process.argv[1]))" $q.appId
    Assert ($LASTEXITCODE -eq 0 -and $appGuid -match '^[a-f0-9-]{36}$') "Could not derive the isolated install key for $($q.appId)"
    $parent = Split-Path -Parent $install
    $userRoot = Join-Path $parent 'per-user'
    $machineRoot = Join-Path $parent 'per-machine'
    Assert (-not (Test-Path -LiteralPath $userRoot) -and -not (Test-Path -LiteralPath $machineRoot)) "Coexistence test requires fresh folders under $parent"
    try {
        Install $q.artifacts[1] $false $userRoot '/currentuser'
        Install $q.artifacts[1] $false $machineRoot '/allusers'
        Assert-Registration CurrentUser $userRoot '0.0.2' 'CurrentUser'
        Assert-Registration LocalMachine $machineRoot '0.0.2' 'all'
        Add-Type -Namespace LxeUpdateTest -Name Ini -MemberDefinition @'
[DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
public static extern bool WritePrivateProfileStringW(string section, string key, string value, string path);
'@
        # Installs made before v0.3.4 have no scope record. A silent update run by an administrator
        # with both registrations would otherwise always pick all users, so the per-user update
        # below is the case that proves the registry fallback.
        foreach ($root in @($machineRoot, $userRoot)) {
            $marker = Join-Path $root 'lxe-legacy-data.ini'
            # PowerShell 5.1 converts $null to an empty string for string parameters.
            $removed = [LxeUpdateTest.Ini]::WritePrivateProfileStringW('LXE', 'scope', [NullString]::Value, $marker)
            Assert $removed "Failed to remove scope from $marker (Win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
            Assert ((Get-Content -LiteralPath $marker -Raw -Encoding Unicode) -notmatch '(?im)^scope=') "scope still present in $marker"
        }
        Install $q.artifacts[2] $true $machineRoot
        Assert-Registration LocalMachine $machineRoot '0.0.3' 'all'
        # The per-user copy is not updated yet and still has no scope record.
        Assert-Registration CurrentUser $userRoot '0.0.2' ''
        Install $q.artifacts[2] $true $userRoot
        Assert-Registration CurrentUser $userRoot '0.0.3' 'CurrentUser'
        Assert-Registration LocalMachine $machineRoot '0.0.3' 'all'
    } finally {
        try { Uninstall-CoexistingCopy $machineRoot '/allusers' }
        finally { Uninstall-CoexistingCopy $userRoot '/currentuser' }
    }
    Write-Host 'PASS silent updates of coexisting installs preserve both registry scopes when neither folder records its scope'
}
[IO.File]::WriteAllText((Join-Path $q.output 'install-results.json'), '{"legacy_upgrade":true,"new_upgrade":true,"var_preserved":true,"cache_matches":true,"locked_file_rollback":true,"locked_stage_cleanup":true,"uninstall_keep":true,"legacy_delete_ignored":true}')
Write-Host "PASS both default and legacy deletion uninstall retain data; no real tunnel changed"
