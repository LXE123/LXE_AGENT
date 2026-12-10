param(
    [Parameter(Mandatory=$true)][string]$ArchivePath,
    [Parameter(Mandatory=$true)][string]$Destination,
    [Parameter(Mandatory=$true)][string]$ResultPath,
    [Parameter(Mandatory=$true)][string]$ReasonPath
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Get-ExtractionReason([string]$outputText, [int]$code) {
    $archiveHeader = $null
    $nextLineIsError = $false
    foreach ($line in ($outputText -split '\r?\n')) {
        $detail = $line.Trim()
        if (-not $detail) { continue }
        if ($detail -match '^(?:Open |System )?ERRORS?:\s*(.*)$') {
            $detail = $Matches[1]
            $nextLineIsError = -not $detail
            if ($nextLineIsError) { continue }
        } elseif ($nextLineIsError) {
            $nextLineIsError = $false
        } else { continue }

        # For a bad archive 7za prints "ERROR: <archive>" before "Open ERROR: <cause>".
        if ($detail -eq $ArchivePath) { $archiveHeader = $detail; continue }
        if ($archiveHeader) { return "$detail ($archiveHeader)" }
        return $detail
    }
    if ($archiveHeader) { return "ERROR: $archiveHeader" }
    return "7-Zip exit code $code"
}

# Redirect the native process streams explicitly. Electron can launch the installer
# with no standard handles. -bse1 keeps 7za's error lines in their original order.
$process = New-Object Diagnostics.Process
try {
    $start = $process.StartInfo
    $start.FileName = Join-Path $PSScriptRoot 'lxe-7za.exe'
    $start.Arguments = 'x -y -bd -bb0 -bse1 -sccUTF-8 "-o' + $Destination + '" -- "' + $ArchivePath + '"'
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $utf8
    $start.StandardErrorEncoding = $utf8
    $null = $process.Start()
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    $process.WaitForExit()
    $code = $process.ExitCode
    if ($code -eq 0) { exit 0 }
    $outputText = $stdout.GetAwaiter().GetResult()
    $errorText = $stderr.GetAwaiter().GetResult()
    if ($errorText) { $outputText += [Environment]::NewLine + $errorText }
    $diagnostic = "7za exit: $code" + [Environment]::NewLine + $outputText
    $reason = Get-ExtractionReason $outputText $code
} catch {
    $code = 2
    $diagnostic = $_.Exception.ToString()
    $reason = $_.Exception.GetBaseException().Message
} finally { $process.Dispose() }

[IO.File]::AppendAllText($ResultPath, $diagnostic, $utf8)
if ($reason.Length -gt 600) { $reason = $reason.Substring(0, 597) + '...' }
[IO.File]::WriteAllBytes($ReasonPath, [Text.Encoding]::Unicode.GetBytes($reason))
exit $code
