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
    $script:reason = $install + '.reason.txt'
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
function Reason {
    Assert ([IO.File]::Exists($reason)) 'Failure reason was not written'
    $text = [Text.Encoding]::Unicode.GetString([IO.File]::ReadAllBytes($reason))
    Assert ($text -and $text -notmatch '[\r\n]') "Failure reason is not one line: $text"
    return $text
}
function Run([string]$action, [int]$expected=0, [int]$retrySeconds=180, [int]$deleteRetrySeconds=30) {
    & $powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -Action $action -InstallRoot $install -StageRoot $stage -BackupRoot $backup -ResultPath $result -ReasonPath $reason -ExecutableName 'a.exe' -MoveRetrySeconds $retrySeconds -DeleteRetrySeconds $deleteRetrySeconds
    Assert ($LASTEXITCODE -eq $expected) "$action exit $LASTEXITCODE, expected $expected`: $([IO.File]::ReadAllText($result))"
    Assert ([IO.File]::ReadAllText((Join-Path $install 'var\db\agent.sqlite3')) -eq 'database sentinel') 'var was modified'
}
Prepare 'commit'
Run 'Promote'
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'new-a') 'New program not promoted'
Run 'Commit'
Assert (-not (Test-Path -LiteralPath $backup)) 'Backup not cleaned after commit'
Assert (-not (Test-Path -LiteralPath $reason)) 'Success wrote a failure reason'
$passed += 'promote/commit preserves var and handles Unicode/space paths'
Prepare 'commit-locked-stage'
[IO.Directory]::CreateDirectory($backup) | Out-Null
$handle = [IO.File]::Open((Join-Path $stage 'z.exe'), 'Open', 'Read', 'None')
try { Run 'Commit' 2 -deleteRetrySeconds 2 } finally { $handle.Dispose() }
Assert ([IO.Directory]::Exists($stage)) 'Commit lost the locked stage'
Assert (-not [IO.Directory]::Exists($backup)) 'A locked stage prevented backup removal'
$log = [IO.File]::ReadAllText($result)
Assert ($log -match ('(?m)^Could not remove ' + [regex]::Escape($stage) + ': [^\r\n]+')) "Missing stage deletion error: $log"
Assert (($log -split '\r?\n') -contains "Removed $backup") "Missing backup deletion result: $log"
$passed += 'commit reports the locked stage and removes the backup independently'
Prepare 'commit-brief-lock'
[IO.Directory]::CreateDirectory($backup) | Out-Null
$ready = $stage + '.ready'
$holder = Start-Job -ArgumentList $stage, $ready -ScriptBlock {
    param($stage, $ready)
    $ErrorActionPreference = 'Stop'
    $handle = [IO.File]::Open((Join-Path $stage 'z.exe'), 'Open', 'Read', 'None')
    try {
        [IO.File]::WriteAllText($ready, 'locked')
        # Wait for the first recursive delete to reach the stage before timing the lock.
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        while ([IO.File]::Exists((Join-Path $stage 'a.exe'))) {
            if ([DateTime]::UtcNow -gt $deadline) { throw 'Commit did not start deleting the stage' }
            Start-Sleep -Milliseconds 50
        }
        Start-Sleep -Seconds 1
    } finally { $handle.Dispose() }
}
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while (-not [IO.File]::Exists($ready)) {
        Assert ($holder.State -eq 'Running' -and [DateTime]::UtcNow -lt $deadline) "Stage lock holder did not start: $($holder.State)"
        Start-Sleep -Milliseconds 50
    }
    Run 'Commit' -deleteRetrySeconds 10
    $holder | Wait-Job | Receive-Job -ErrorAction Stop
} finally { $holder | Remove-Job -Force }
Assert (-not [IO.Directory]::Exists($stage) -and -not [IO.Directory]::Exists($backup)) 'Commit did not finish after the stage lock was released'
$passed += 'commit retries a short stage lock and removes both folders'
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
Prepare 'var-tool'
$workspace = Join-Path $install 'var\workspace'
[IO.Directory]::CreateDirectory($workspace) | Out-Null
$toolPath = Join-Path $workspace 'tool.exe'
Copy-Item -LiteralPath $ping -Destination $toolPath
$tool = Start-Process -FilePath $toolPath -ArgumentList '-n 600 127.0.0.1' -WindowStyle Hidden -PassThru
try {
    $null = $tool.Handle
    Run 'Promote'
    Assert (-not $tool.HasExited) 'Promote stopped the workspace tool'
    $log = [IO.File]::ReadAllText($result)
    Assert ($log -notmatch "\b$($tool.Id)\b") "Workspace tool PID was logged: $log"
    Assert (-not $log.Contains('Program is open in another Windows session')) "Unexpected session warning: $log"
    Run 'Commit'
    Assert (-not $tool.HasExited) 'Commit stopped the workspace tool'
    Assert ([IO.File]::Exists($toolPath)) 'Workspace tool file was removed'
} finally {
    if (-not $tool.HasExited) { Stop-Process -InputObject $tool -Force }
}
$passed += 'var-tool keeps the workspace tool running through promote and commit'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'SKIP other-session requires an elevated administrator to start a scheduled task'
} else {
    Prepare 'other-session'
    $blockerPath = Join-Path $install 'blocker.exe'
    Copy-Item -LiteralPath $ping -Destination $blockerPath
    $taskName = 'LxeUpdateTest-' + [guid]::NewGuid().ToString('N')
    $ownSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
    # A SYSTEM task runs in session 0. Over SSH the runner itself is in session 0, so run
    # the blocker on this user's signed-in desktop instead.
    if ($ownSession -eq 0) {
        $taskUser = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive
    } else {
        $taskUser = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount
    }
    $taskCreated = $false
    $blocker = $null
    $instance = $null
    try {
        Register-ScheduledTask -TaskName $taskName -Action (New-ScheduledTaskAction -Execute $blockerPath -Argument '-n 600 127.0.0.1') -Principal $taskUser | Out-Null
        $taskCreated = $true
        Start-ScheduledTask -TaskName $taskName
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        do {
            $instance = Get-CimInstance Win32_Process -Filter "Name = 'blocker.exe'" |
                Where-Object { $_.ExecutablePath -eq $blockerPath -and $_.SessionId -ne $ownSession } | Select-Object -First 1
            if ($instance) { break }
            Start-Sleep -Milliseconds 200
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not $instance -and $ownSession -eq 0) {
            Write-Host 'SKIP other-session needs this user signed in on the desktop when the runner is in session 0'
        } else {
            Assert ($null -ne $instance) "Scheduled task did not start $blockerPath in another session"
            $blocker = Get-Process -Id $instance.ProcessId
            $null = $blocker.Handle
            Run 'Promote' 3 5
            Assert (-not $blocker.HasExited) 'Promote stopped the other session'
            Assert ([IO.File]::ReadAllText($result).Contains("PID $($blocker.Id), session $($instance.SessionId), $blockerPath")) 'Other-session process was not logged'
            Assert (-not (Test-Path -LiteralPath (Join-Path $backup 'transaction.json'))) 'Promote started a transaction before checking sessions'
            Assert ([IO.File]::Exists((Join-Path $install 'resources\app.asar'))) 'Old resources moved'
            Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Old a.exe changed'
            Assert ([IO.File]::ReadAllText((Join-Path $install 'z.exe')) -eq 'old-z') 'Old z.exe changed'
            Assert ([IO.File]::ReadAllText((Join-Path $stage 'a.exe')) -eq 'new-a') 'Staged program changed'
        }
    } finally {
        if ($taskCreated) {
            Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
        }
        if ($blocker -and -not $blocker.WaitForExit(5000)) { $blocker.Kill(); $blocker.WaitForExit() }
    }
    if ($instance) {
        Run 'Promote'
        Run 'Commit'
        $passed += "other-session leaves the program running in session $($instance.SessionId) and the old program intact; retry succeeds after it exits"
    }
}
Prepare 'rollback'
Run 'Promote'; Run 'Rollback'; Run 'Rollback'
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Rollback did not restore old program'
$passed += 'explicit rollback is repeatable'
Prepare 'failed-rollback'
Run 'Promote'
$handle = [IO.File]::Open((Join-Path $backup 'program\z.exe'), 'Open', 'Read', 'None')
try {
    # A second Promote rejects the open transaction and tries to restore it.
    Run 'Promote' 2 0
    Run 'Rollback' 2 0
    $retained = @([IO.File]::ReadAllLines($result) | Where-Object { $_ -eq "Backup retained at: $backup" })
    Assert ($retained.Count -eq 2) 'Both failed rollback attempts should identify the retained backup'
} finally { $handle.Dispose() }
Run 'Rollback'
Assert ([IO.File]::ReadAllText((Join-Path $install 'z.exe')) -eq 'old-z') 'Retry could not restore the retained backup'
Run 'Commit'
$passed += 'failed rollback identifies the retained backup and can resume after the lock is released'
Prepare 'locked-old'
$handle = [IO.File]::Open((Join-Path $install 'z.exe'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
try { Run 'Promote' 2 3 } finally { $handle.Dispose() }
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Partial backup failed to restore'
Assert ([IO.File]::ReadAllText($result).Contains('IOException')) 'Actual lock error not retained'
Assert ([IO.File]::ReadAllText($result).Contains('failed, retrying')) 'Lock was not retried before giving up'
$passed += 'locked old file restores previously moved files'
# Another program holds a file inside resources until the helper has retried, then lets go.
function Promote-WhileHeld([int]$holdMs, [string]$reopenPath) {
    $ready = $install + '.' + [guid]::NewGuid().ToString('N') + '.ready'
    [IO.File]::WriteAllText($result, '')
    $holder = Start-Job -ArgumentList (Join-Path $install 'resources\app.asar'), $ready, $result, $holdMs, $reopenPath -ScriptBlock {
        param($target, $ready, $result, $holdMs, $reopenPath)
        $ErrorActionPreference = 'Stop'
        $handle = [IO.File]::Open($target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
        $reopened = $null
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
            if (-not $text -or -not $text.Contains('failed, retrying')) { throw "Missing retry in $result" }
            if ($reopenPath) {
                $env:LXE_TEST_LOCK = Join-Path (Split-Path -Parent $target) 'held.txt'
                $env:LXE_TEST_READY = $ready + '.reopened'
                $command = @'
$ErrorActionPreference = 'Stop'
$lock = [IO.File]::Open($env:LXE_TEST_LOCK, 'Open', 'Read', 'None')
try {
    [IO.File]::WriteAllText($env:LXE_TEST_READY, 'locked')
    Start-Sleep -Seconds 120
} finally { $lock.Dispose() }
'@
                $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
                $wait.Restart()
                while (-not [IO.File]::Exists($env:LXE_TEST_READY)) {
                    if ($wait.ElapsedMilliseconds -gt 15000) { throw "Reopened process did not lock $env:LXE_TEST_LOCK" }
                    # A rescan can kill PowerShell during startup, before its command has run.
                    if (-not $reopened -or $reopened.HasExited) {
                        if ([IO.File]::Exists($env:LXE_TEST_READY)) { break }
                        if ($reopened -and $reopened.ExitCode -ne -1) { throw "holder.exe exited during startup: $($reopened.ExitCode)" }
                        $reopened = Start-Process $reopenPath -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $encoded" -WindowStyle Hidden -PassThru
                    }
                    Start-Sleep -Milliseconds 50
                }
                # Only holder.exe now keeps resources locked. Keep the job alive until Promote stops it.
                $handle.Dispose()
                if (-not $reopened.WaitForExit(30000)) { throw 'Promote did not stop holder.exe within 30 seconds' }
                $reopened.Id
            } else {
                Start-Sleep -Milliseconds $holdMs
            }
        } finally {
            $handle.Dispose()
            if ($reopened -and -not $reopened.HasExited) { Stop-Process -InputObject $reopened -Force }
        }
    }
    try {
        $wait = [Diagnostics.Stopwatch]::StartNew()
        while (-not [IO.File]::Exists($ready)) {
            Assert ($holder.State -eq 'Running' -and $wait.ElapsedMilliseconds -lt 30000) "Lock holder did not start: $($holder.State)"
            Start-Sleep -Milliseconds 100
        }
        $wait.Restart()
        Run 'Promote'
        $elapsed = $wait.Elapsed
        $holder | Wait-Job | Out-Null
        $reopenedId = Receive-Job $holder -ErrorAction Stop
    } finally { $holder | Remove-Job -Force }
    $log = [IO.File]::ReadAllText($result)
    Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'new-a') "New program not promoted after a $holdMs ms lock"
    Assert ($log -match 'failed, retrying \(\d+ ms\): System\.IO\.IOException') "Lock error not logged: $log"
    Assert ($log -match 'Moved .*resources after \d+ failed attempts in (\d+) ms') "Retry success not logged: $log"
    Assert ([int]$Matches[1] -ge $holdMs) "Move finished before the lock was released: $log"
    if ($reopenPath) {
        Assert ($elapsed.TotalSeconds -lt 60) "Promote took $elapsed after reopening"
        Assert ($log.Contains("Stopped running program before replacement: $reopenedId $reopenPath")) "Missing stop for reopened holder.exe: $log"
        Assert (-not (Get-Process -Id $reopenedId -ErrorAction SilentlyContinue)) 'Reopened holder.exe is still running'
    }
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
Prepare 'reopened-during-move'
$reopenPath = Join-Path $install 'resources\holder.exe'
$systemPowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
Copy-Item -LiteralPath $systemPowerShell -Destination $reopenPath
if (Test-Path -LiteralPath ($systemPowerShell + '.config')) {
    Copy-Item -LiteralPath ($systemPowerShell + '.config') -Destination ($reopenPath + '.config')
}
[IO.File]::WriteAllText((Join-Path $install 'resources\held.txt'), 'second lock')
$null = Promote-WhileHeld 0 $reopenPath
$passed += 'a program reopened during a move is stopped and the update completes'
Prepare 'locked-new'
$handle = [IO.File]::Open((Join-Path $stage 'z.exe'), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
try { Run 'Promote' 2 3 } finally { $handle.Dispose() }
Assert ([IO.File]::ReadAllText((Join-Path $install 'a.exe')) -eq 'old-a') 'Partial new promotion failed to restore'
Assert ([IO.File]::ReadAllText((Join-Path $install 'z.exe')) -eq 'old-z') 'Old program was lost'
$lockedReason = Reason
Assert (-not [IO.File]::ReadAllText($result).Contains('Backup retained at')) 'Successful Promote rollback reported a retained backup'
Assert ($lockedReason.StartsWith("Could not move $(Join-Path $stage 'z.exe'): ")) "Locked-file reason does not name the file: $lockedReason"
$passed += 'locked new file rolls back after partial promotion and reports the IO error'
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
$unrelatedReason = Reason
Assert ($unrelatedReason -eq "Installation directory is not empty and is not an LXE installation: $install") "Unexpected reason: $unrelatedReason"
$passed += 'unrelated nonempty directories are rejected without changes and report the folder'
$passed | ForEach-Object { Write-Host "PASS $_" }
Write-Host "Passed $($passed.Count) Windows filesystem scenarios. Artifacts: $OutputRoot"
