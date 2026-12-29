# Only the Windows Actions job uses this wrapper. Sampling is best effort.
$ErrorActionPreference = 'Stop'
$sampler = $null
$csv = Join-Path ([IO.Path]::GetTempPath()) "lxe-ci-$([guid]::NewGuid()).csv"
$counters = @(
    '"\Processor(_Total)\% Processor Time"'
    '"\Memory\Available MBytes"'
    '"\PhysicalDisk(_Total)\Avg. Disk sec/Read"'
    '"\PhysicalDisk(_Total)\Avg. Disk sec/Write"'
    '"\TCPv4\Connections Established"'
    '"\TCPv4\Connection Failures"'
)

try {
    # Write directly to CSV so samples survive termination without mixing with test output.
    $sampler = Start-Process -FilePath "$env:SystemRoot\System32\typeperf.exe" -NoNewWindow -PassThru -ArgumentList (
        $counters + @('-si', '5', '-o', ('"' + $csv + '"'))
    )
} catch {
    Write-Warning "Cannot start Windows counters: $_"
}

try {
    bun run verify:source
    $result = $LASTEXITCODE
} finally {
    if ($sampler) {
        Write-Host '::group::Windows resource samples (5s, runner local time)'
        try {
            if ($sampler.HasExited) {
                Write-Warning "typeperf exited early with code $($sampler.ExitCode)"
            } else {
                $sampler.Kill()
                if (-not $sampler.WaitForExit(2000)) { Write-Warning 'typeperf has not exited yet' }
            }
            $rows = @(Get-Content -LiteralPath $csv)
            if ($rows.Count -lt 2) { Write-Warning 'No Windows resource samples collected' }
            $rows | ForEach-Object { Write-Host $_ }
        } catch {
            Write-Warning "Cannot finish Windows sampling: $_"
        } finally {
            $sampler.Dispose()
            Remove-Item -LiteralPath $csv -ErrorAction SilentlyContinue
            Write-Host '::endgroup::'
        }
    }
}
exit $result
