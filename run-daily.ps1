param(
    [ValidateSet('DryRun', 'FeedsOnly', 'Write', 'Publish')]
    [string]$Mode = 'DryRun'
)

$ErrorActionPreference = 'Stop'
$journalMode = @{
    DryRun = '--dry-run'
    FeedsOnly = '--feeds-only'
    Write = '--write'
    Publish = '--publish'
}[$Mode]

& node (Join-Path $PSScriptRoot 'scripts/daily.mjs') $journalMode
exit $LASTEXITCODE
