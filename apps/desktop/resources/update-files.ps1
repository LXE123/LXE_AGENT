param(
    [Parameter(Mandatory=$true)][ValidateSet('Promote','Rollback','Commit')][string]$Action,
    [Parameter(Mandatory=$true)][string]$InstallRoot,
    [Parameter(Mandatory=$true)][string]$StageRoot,
    [Parameter(Mandatory=$true)][string]$BackupRoot,
    [Parameter(Mandatory=$true)][string]$ResultPath,
    # One line with the actual error, shown in the installer's failure dialog.
    [string]$ReasonPath,
    [string]$ProductName = 'LXE Agent',
    [string]$ExecutableName = 'LXE Agent.exe',
    [ValidateRange(0, 3600)][int]$MoveRetrySeconds = 180,
    [ValidateRange(0, 3600)][int]$DeleteRetrySeconds = 30
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
# Access denied, sharing violation, lock violation.
$retryableHResults = @(-2147024891, -2147024864, -2147024863)
function Stop-RunningPrograms([switch]$BeforeTransaction) {
    # Win32_Process reports paths of both 32- and 64-bit programs to the 32-bit helper.
    try { $running = @(Get-CimInstance Win32_Process -ErrorAction Stop) }
    catch {
        # Never block the update on a broken process list: a program that still holds
        # files makes the move fail and roll back with the real error.
        [IO.File]::AppendAllText($ResultPath, ("`r`nFailed to list running programs: " + $_.Exception.ToString()), $utf8)
        return
    }
    $sameSession = foreach ($item in $running) {
        $path = $item.ExecutablePath
        if ($item.ProcessId -eq $PID -or -not $path) { continue }
        # Programs under var can keep running because Promote never moves that folder.
        if ($path.StartsWith($varPrefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
        $inInstall = $path.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)
        $inBackup = -not $BeforeTransaction -and $path.StartsWith($backupPrefix, [StringComparison]::OrdinalIgnoreCase)
        if (-not ($inInstall -or $inBackup)) { continue }
        if ($item.SessionId -ne $helperSession) {
            if ($reportedOtherProcesses.Add("$($item.ProcessId)/$($item.CreationDate.Ticks)")) {
                [IO.File]::AppendAllText($ResultPath, "`r`nProgram is open in another Windows session; leaving it running: PID $($item.ProcessId), session $($item.SessionId), $path", $utf8)
            }
            continue
        }
        $item
    }
    # Exit before stopping anyone or creating a journal. The installer can retry this check.
    if ($BeforeTransaction -and $reportedOtherProcesses.Count) { exit 3 }
    $stopped = foreach ($item in $sameSession) {
        $path = $item.ExecutablePath
        try {
            $process = Get-Process -Id $item.ProcessId -ErrorAction Stop
            # Keep a handle to this process so we can wait even if it exits immediately.
            $null = $process.Handle
            # The process id may have been reused since the listing.
            if ($process.SessionId -ne $helperSession -or [Math]::Abs(($process.StartTime - $item.CreationDate).TotalSeconds) -gt 1) { continue }
            Stop-Process -InputObject $process -Force -ErrorAction Stop
            @{ Process = $process; Path = $path }
        } catch {
            [IO.File]::AppendAllText($ResultPath, ("`r`nFailed to stop $($item.ProcessId) ${path}: " + $_.Exception.ToString()), $utf8)
        }
    }
    $wait = [Diagnostics.Stopwatch]::StartNew()
    foreach ($target in $stopped) {
        $process = $target.Process
        try {
            $remaining = [int][Math]::Max(0L, 15000 - $wait.ElapsedMilliseconds)
            if ($process.WaitForExit($remaining)) {
                $message = "Stopped running program before replacement: $($process.Id) $($target.Path)"
            } else {
                $message = "Timed out waiting for $($process.Id) $($target.Path) to exit before replacement"
            }
        } catch {
            $message = "Failed to wait for $($process.Id) $($target.Path): " + $_.Exception.ToString()
        }
        [IO.File]::AppendAllText($ResultPath, ("`r`n" + $message), $utf8)
    }
}
function Move-Entry([string]$from, [string]$to, [switch]$Promoting) {
    # Windows Compatibility Telemetry (compattelrunner.exe) reads every program file of a newly
    # installed app, which took about 2 minutes for resources\runtime. While anything inside a
    # folder is open, Windows refuses to move the folder. A move happens whole or not at all,
    # so wait for the scan instead of rolling back the update.
    $wait = [Diagnostics.Stopwatch]::StartNew()
    $failures = 0
    $nextLog = 0
    while ($true) {
        try {
            if ([IO.Directory]::Exists($from)) { [IO.Directory]::Move($from, $to) }
            else { [IO.File]::Move($from, $to) }
            if ($failures) { [IO.File]::AppendAllText($ResultPath, ("`r`nMoved $from after $failures failed attempts in $($wait.ElapsedMilliseconds) ms"), $utf8) }
            return
        } catch {
            $failure = $_.Exception
            if ($failure -is [Management.Automation.MethodInvocationException] -and $failure.InnerException) { $failure = $failure.InnerException }
            if ($failure.HResult -notin $retryableHResults -or $wait.ElapsedMilliseconds -ge $MoveRetrySeconds * 1000) {
                # File.Move omits the path from its message; name the entry and keep the original as the inner exception.
                throw (New-Object IO.IOException ("Could not move ${from}: " + $failure.Message), $failure)
            }
            $failures++
            if ($wait.ElapsedMilliseconds -ge $nextLog) {
                [IO.File]::AppendAllText($ResultPath, ("`r`nMove of $from failed, retrying ($($wait.ElapsedMilliseconds) ms): " + $failure.GetType().FullName + ': ' + $failure.Message), $utf8)
                $nextLog = $wait.ElapsedMilliseconds + 10000
            }
            if ($Promoting -and $sinceProcessScan.ElapsedMilliseconds -ge 2000) {
                Stop-RunningPrograms
                $sinceProcessScan.Restart()
            }
            Start-Sleep -Milliseconds 250
        }
    }
}
function Get-Reason([Exception]$failure) {
    if ($failure -is [Management.Automation.MethodInvocationException] -and $failure.InnerException) { $failure = $failure.InnerException }
    return ($failure.Message -replace '\s*[\r\n]+\s*', ' ').Trim()
}
function Assert-SafeRoot([string]$root) {
    if ((Test-Path -LiteralPath $root) -and ((Get-Item -LiteralPath $root -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Installer root is a reparse point: $root" }
}
function Remove-TransactionDirectory([string]$root) {
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while ($true) {
        try {
            Assert-SafeRoot $root
            [IO.Directory]::Delete($root, $true)
            break
        } catch [IO.DirectoryNotFoundException] {
            if ([IO.Directory]::Exists($root)) { throw }
            return
        } catch {
            if ($_.Exception.GetBaseException().HResult -notin $retryableHResults -or $wait.ElapsedMilliseconds -ge $DeleteRetrySeconds * 1000) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
    return "Removed $root"
}
function Write-Journal {
    $temporary = $script:journalPath + '.tmp'
    [IO.File]::WriteAllText($temporary, ($script:journal | ConvertTo-Json -Depth 5 -Compress), $utf8)
    if ([IO.File]::Exists($script:journalPath)) { [IO.File]::Replace($temporary, $script:journalPath, [NullString]::Value) }
    else { [IO.File]::Move($temporary, $script:journalPath) }
}
function Restore-Program {
    if (-not [IO.File]::Exists($script:journalPath)) { return }
    $script:journal = [IO.File]::ReadAllText($script:journalPath) | ConvertFrom-Json
    if ($journal.install -ne $InstallRoot -or $journal.stage -ne $StageRoot -or $journal.backup -ne $BackupRoot) { throw 'Update journal roots do not match' }
    foreach ($name in @($journal.new) + @($journal.old)) {
        if ($name -eq 'var' -or [IO.Path]::GetFileName($name) -ne $name -or $name -in @('.', '..', '')) { throw 'Unsafe update journal entry' }
    }
    foreach ($name in @($journal.new)) {
        $from = Join-Path $InstallRoot $name
        if (Test-Path -LiteralPath $from) { Move-Entry $from (Join-Path $StageRoot $name) }
        $script:journal.new = @($script:journal.new | Where-Object { $_ -ne $name }); Write-Journal
    }
    foreach ($name in @($journal.old)) {
        $from = Join-Path (Join-Path $BackupRoot 'program') $name
        if (Test-Path -LiteralPath $from) { Move-Entry $from (Join-Path $InstallRoot $name) }
        $script:journal.old = @($script:journal.old | Where-Object { $_ -ne $name }); Write-Journal
    }
    $script:journal.old = @(); $script:journal.new = @(); Write-Journal
}
try {
    $InstallRoot = [IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')
    $StageRoot = [IO.Path]::GetFullPath($StageRoot).TrimEnd('\')
    $BackupRoot = [IO.Path]::GetFullPath($BackupRoot).TrimEnd('\')
    if ($InstallRoot -eq [IO.Path]::GetPathRoot($InstallRoot).TrimEnd('\') -or
        -not $StageRoot.StartsWith($InstallRoot + '.new-', [StringComparison]::OrdinalIgnoreCase) -or
        -not $BackupRoot.StartsWith($InstallRoot + '.old-', [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetDirectoryName($StageRoot) -ne [IO.Path]::GetDirectoryName($InstallRoot) -or
        [IO.Path]::GetDirectoryName($BackupRoot) -ne [IO.Path]::GetDirectoryName($InstallRoot)) { throw 'Unsafe installer transaction roots' }
    Assert-SafeRoot $InstallRoot
    if ($Action -ne 'Commit') {
        Assert-SafeRoot $StageRoot
        Assert-SafeRoot $BackupRoot
    }
    $script:journalPath = Join-Path $BackupRoot 'transaction.json'
    if ($Action -eq 'Promote') {
        $dataRoots = @((Join-Path $env:LOCALAPPDATA $ProductName))
        if ($env:LXE_DATA_ROOT) { $dataRoots += $env:LXE_DATA_ROOT }
        foreach ($dataRoot in $dataRoots) {
            $dataPath = [IO.Path]::GetFullPath($dataRoot).TrimEnd('\')
            if ($InstallRoot.Equals($dataPath, [StringComparison]::OrdinalIgnoreCase) -or
                $InstallRoot.StartsWith($dataPath + '\', [StringComparison]::OrdinalIgnoreCase) -or
                $dataPath.StartsWith($InstallRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Installation overlaps user data: $dataPath" }
        }
        if ([IO.Directory]::Exists($InstallRoot)) {
            $entries = @(Get-ChildItem -LiteralPath $InstallRoot -Force | Where-Object Name -ne 'var')
            if ($entries.Count -and -not ([IO.File]::Exists((Join-Path $InstallRoot $ExecutableName)) -and [IO.File]::Exists((Join-Path $InstallRoot 'resources\app.asar')))) {
                throw "Installation directory is not empty and is not an LXE installation: $InstallRoot"
            }
        }
        if (Test-Path -LiteralPath (Join-Path $StageRoot 'var')) { throw 'Installer payload must not contain var' }
        if (-not [IO.Directory]::Exists($StageRoot)) { throw "Staged application is missing: $StageRoot" }
        if ([IO.File]::Exists($journalPath)) { throw 'Transaction already exists; restore it before retrying' }
        $installPrefix = $InstallRoot + '\'
        $varPrefix = $InstallRoot + '\var\'
        $backupProgram = Join-Path $BackupRoot 'program'
        $backupPrefix = $backupProgram + '\'
        $helperSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
        $reportedOtherProcesses = New-Object 'System.Collections.Generic.HashSet[string]'
        Stop-RunningPrograms -BeforeTransaction
        $sinceProcessScan = [Diagnostics.Stopwatch]::StartNew()
        [IO.Directory]::CreateDirectory($InstallRoot) | Out-Null
        [IO.Directory]::CreateDirectory($backupProgram) | Out-Null
        $script:journal = @{install=$InstallRoot;stage=$StageRoot;backup=$BackupRoot;old=@();new=@()}
        Write-Journal
        # var remains in place, including when it is a user-managed junction.
        foreach ($entry in Get-ChildItem -LiteralPath $InstallRoot -Force) {
            if ($entry.Name -eq 'var') { continue }
            $journal.old += $entry.Name; Write-Journal
            Move-Entry $entry.FullName (Join-Path $backupProgram $entry.Name) -Promoting
        }
        foreach ($entry in Get-ChildItem -LiteralPath $StageRoot -Force) {
            $journal.new += $entry.Name; Write-Journal
            Move-Entry $entry.FullName (Join-Path $InstallRoot $entry.Name) -Promoting
        }
    } elseif ($Action -eq 'Rollback') { Restore-Program }
    elseif ($Action -eq 'Commit') {
        # Only transaction-owned directories are removed. Never walk the install root.
        $firstDeleteError = $null
        $outcomes = foreach ($root in @($StageRoot, $BackupRoot)) {
            try { Remove-TransactionDirectory $root } catch {
                "Could not remove ${root}: $(Get-Reason $_.Exception)"
                if (-not $firstDeleteError) { $firstDeleteError = $_ }
            }
        }
        if ($outcomes) { [IO.File]::AppendAllText($ResultPath, ("`r`n" + ($outcomes -join "`r`n")), $utf8) }
        if ($firstDeleteError) { throw $firstDeleteError }
    }
    [IO.File]::AppendAllText($ResultPath, ("`r`n" + $Action + ' succeeded'), $utf8)
    exit 0
} catch {
    $diagnostic = $_.Exception.ToString()
    $reason = Get-Reason $_.Exception
    $rollbackFailed = $Action -eq 'Rollback'
    if ($Action -eq 'Promote') {
        try { Restore-Program } catch {
            $rollbackFailed = $true
            $diagnostic += "`r`nRollback failed: " + $_.Exception.ToString()
            $reason += ' / Rollback failed: ' + (Get-Reason $_.Exception)
        }
    }
    if ($rollbackFailed -and [IO.Directory]::Exists($BackupRoot)) { $diagnostic += "`r`nBackup retained at: " + $BackupRoot }
    [IO.File]::AppendAllText($ResultPath, ("`r`n" + $diagnostic), $utf8)
    if ($ReasonPath) {
        if ($reason.Length -gt 600) { $reason = $reason.Substring(0, 600) + '...' }
        # NSIS reads this with FileReadUTF16LE, which keeps Chinese paths intact on every locale.
        try { [IO.File]::WriteAllBytes($ReasonPath, [Text.Encoding]::Unicode.GetBytes($reason)) } catch {
            [IO.File]::AppendAllText($ResultPath, ("`r`nFailed to write failure reason: " + $_.Exception.ToString()), $utf8)
        }
    }
    exit 2
}
