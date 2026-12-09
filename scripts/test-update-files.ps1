param([string]$OutputRoot)
$ErrorActionPreference = 'Stop'
if (-not $OutputRoot) { $OutputRoot = Join-Path $env:TEMP ('lxe-update-files-' + [guid]::NewGuid().ToString('N')) }
$helper = Join-Path $PSScriptRoot '..\apps\desktop\resources\update-files.ps1'
[IO.Directory]::CreateDirectory($OutputRoot) | Out-Null
$passed = @()
function Assert([bool]$condition, [string]$message) { if (-not $condition) { throw $message } }
function Prepare([string]$name) {
    $script:install = Join-Path $OutputRoot ($name + ' ' + [char]0x6D4B + [char]0x8BD5)
    $script:stage = $install + '.new-test'
    $script:backup = $install + '.old-test'
    $script:result = $install + '.log'
    [IO.Directory]::CreateDirectory((Join-Path $install 'var\db')) | Out-Null
    [IO.Directory]::CreateDirectory($stage) | Out-Null
    foreach ($root in @($install, $stage)) {
        [IO.Directory]::CreateDirectory((Join-Path $root 'resources')) | Out-Null
        [IO.File]::WriteAllText((Join-Path $root 'resources\app.asar'), 'qualification application')
    }
    [IO.File]::WriteAllText((Join-Path $install 'a.exe'), 'old-a')
    [IO.File]::WriteAllText((Join-Path $install 'z.exe'), 'old-z')
    [IO.File]::WriteAllText((Join-Path $install 'var\db\agent.sqlite3'), 'database sentinel')
    [IO.File]::WriteAllText((Join-Path $stage 'a.exe'), 'new-a')
    [IO.File]::WriteAllText((Join-Path $stage 'z.exe'), 'new-z')
}
# The installer is 32-bit and starts 32-bit PowerShell; run the helper the same way.
$powershell = Join-Path $env:SystemRoot 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powershell)) { $powershell = 'powershell.exe' }
function Run([string]$action, [int]$expected=0, [int]$retrySeconds=180) {
    & $powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -Action $action -InstallRoot $install -StageRoot $stage -BackupRoot $backup -ResultPath $result -ExecutableName 'a.exe' -MoveRetrySeconds $retrySeconds
    Assert ($LASTEXITCODE -eq $expected) "$action exit $LASTEXITCODE, expected $expected`: $([IO.File]::ReadAllText($result))"
    Assert ([IO.File]::ReadAllText((Join-Path $install 'var\db\agent.sqlite3')) -eq 'database sentinel') 'var was modified'
}
Prepare 'commit'
Run 'Promote'
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'new-a') 'New program not promoted'
Run 'Commit'
Assert (-not (Test-Path -LiteralPath $backup)) 'Backup not cleaned after commit'
$passed += 'promote/commit preserves var and handles Unicode/space paths'
Prepare 'running-old'
$sibling = $install + '.other'
[IO.Directory]::CreateDirectory($sibling) | Out-Null
$ping = Join-Path $env:SystemRoot 'System32\ping.exe'
$runnerPath = Join-Path $install 'runner.exe'
$siblingPath = Join-Path $sibling 'runner.exe'
Copy-Item -LiteralPath $ping -Destination $runnerPath
Copy-Item -LiteralPath $ping -Destination $siblingPath
$siblingRunner = $null
$runner = Start-Process -FilePath $runnerPath -ArgumentList '-n 120 127.0.0.1' -WindowStyle Hidden -PassThru
try {
    $siblingRunner = Start-Process -FilePath $siblingPath -ArgumentList '-n 120 127.0.0.1' -WindowStyle Hidden -PassThru
    Assert (-not $runner.HasExited) 'Install runner exited before promotion'
    Assert (-not $siblingRunner.HasExited) 'Sibling runner exited before promotion'
    Run 'Promote'
    Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'new-a') 'New program not promoted'
    Assert $runner.HasExited 'Install runner still running after promotion'
    Assert (-not $siblingRunner.HasExited) 'Promotion stopped the sibling runner'
    Assert ([IO.File]::ReadAllText($result).Contains("Stopped running program before replacement: $($runner.Id) ")) 'Install runner stop was not logged'
} finally {
    if ($siblingRunner -and -not $siblingRunner.HasExited) { Stop-Process -InputObject $siblingRunner -Force }
    if (-not $runner.HasExited) { Stop-Process -InputObject $runner -Force }
}
Run 'Commit'
$passed += 'running-old stops the install runner and leaves the sibling runner running'
Prepare 'rollback'
Run 'Promote'; Run 'Rollback'; Run 'Rollback'
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Rollback did not restore old program'
$passed += 'explicit rollback is repeatable'
Prepare 'locked-old'
$handle = [IO.File]::Open((Join-Path $install 'z.exe'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
try { Run 'Promote' 2 3 } finally { $handle.Dispose() }
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Partial backup failed to restore'
Assert ([IO.File]::ReadAllText($result).Contains('IOException')) 'Actual lock error not retained'
Assert ([IO.File]::ReadAllText($result).Contains('failed, retrying')) 'Lock was not retried before giving up'
$passed += 'locked old file restores previously moved files'
# Another program holds a file inside resources until the helper has retried, then lets go.
function Promote-WhileHeld([int]$holdMs) {
    $ready = $install + '.ready'
    $holder = Start-Job -ArgumentList (Join-Path $install 'resources\app.asar'), $ready, $result, $holdMs -ScriptBlock {
        param($target, $ready, $result, $holdMs)
        $handle = [IO.File]::Open($target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
        try {
            [IO.File]::WriteAllText($ready, 'locked')
            $wait = [Diagnostics.Stopwatch]::StartNew()
            while ($wait.ElapsedMilliseconds -lt 20000) {
                if ([IO.File]::Exists($result)) {
                    $stream = [IO.File]::Open($result, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
                    try { $text = (New-Object IO.StreamReader($stream)).ReadToEnd() } finally { $stream.Dispose() }
                    if ($text.Contains('failed, retrying')) { break }
                }
                Start-Sleep -Milliseconds 100
            }
            Start-Sleep -Milliseconds $holdMs
        } finally { $handle.Dispose() }
    }
    try {
        $wait = [Diagnostics.Stopwatch]::StartNew()
        while (-not [IO.File]::Exists($ready)) {
            Assert ($holder.State -eq 'Running' -and $wait.ElapsedMilliseconds -lt 30000) "Lock holder did not start: $($holder.State)"
            Start-Sleep -Milliseconds 100
        }
        Run 'Promote'
    } finally { $holder | Wait-Job -Timeout 60 | Out-Null; $holder | Remove-Job -Force }
    $log = [IO.File]::ReadAllText($result)
    Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'new-a') "New program not promoted after a $holdMs ms lock"
    Assert ($log -match 'failed, retrying \(\d+ ms\): System\.IO\.IOException') "Lock error not logged: $log"
    Assert ($log -match 'Moved .*resources after \d+ failed attempts in (\d+) ms') "Retry success not logged: $log"
    Assert ([int]$Matches[1] -ge $holdMs) "Move finished before the lock was released: $log"
    Run 'Commit'
    return $log
}
Prepare 'brief-lock'
$null = Promote-WhileHeld 500
$passed += 'brief lock on resources is retried and the update completes'
Prepare 'long-lock'
$log = Promote-WhileHeld 15000
$retryLines = ([regex]::Matches($log, 'failed, retrying')).Count
Assert ($retryLines -ge 2 -and $retryLines -le 3) "Expected one retry line per 10 seconds, got $retryLines`: $log"
$passed += 'a 15-second lock is waited out with one log line per 10 seconds'
Prepare 'locked-new'
$handle = [IO.File]::Open((Join-Path $stage 'z.exe'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
try { Run 'Promote' 2 3 } finally { $handle.Dispose() }
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Partial new promotion failed to restore'
Assert ([IO.File]::ReadAllText((Join-Path $install 'z.exe')) -eq 'old-z') 'Old program was lost'
$passed += 'locked new file rolls back after partial promotion'
Prepare 'unsafe-payload'
[IO.Directory]::CreateDirectory((Join-Path $stage 'var')) | Out-Null
Run 'Promote' 2
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Invalid payload changed program'
$passed += 'payload cannot replace var'
Prepare 'cleanup-diagnostic'
[IO.File]::WriteAllText($result, '7za exit: 2; fixture extraction failure')
Run 'Commit'
Assert ([IO.File]::ReadAllText($result).Contains('fixture extraction failure')) 'Cleanup overwrote the original failure'
$passed += 'staging cleanup preserves the original extraction diagnostic'
Prepare 'data-overlap'
$previousDataRoot = $env:LXE_DATA_ROOT
try {
    $env:LXE_DATA_ROOT = Join-Path $install 'data'
    Run 'Promote' 2
} finally { $env:LXE_DATA_ROOT = $previousDataRoot }
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Overlapping data directory changed program'
$passed += 'installation cannot overlap an explicit data directory'
Prepare 'unrelated-directory'
Remove-Item -LiteralPath (Join-Path $install 'resources\app.asar')
Run 'Promote' 2
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Unrelated nonempty directory was overwritten'
$passed += 'unrelated nonempty directories are rejected without changes'
$passed | ForEach-Object { Write-Host "PASS $_" }
Write-Host "Passed $($passed.Count) Windows filesystem scenarios. Artifacts: $OutputRoot"
