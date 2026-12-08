param([switch]$Test)

$ErrorActionPreference = 'Stop'
if ((Get-TimeZone).Id -ne 'Tokyo Standard Time') {
    throw 'The daily trigger requires the Windows time zone Tokyo Standard Time.'
}
$journalNode = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$journalGit = (Get-Command git.exe -CommandType Application | Select-Object -First 1).Source
$journalCodex = (Get-Command codex.cmd -CommandType Application | Select-Object -First 1).Source
$journalUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$journalScript = Join-Path $PSScriptRoot 'scripts\scheduled.mjs'
if ($Test) {
    $journalTask = 'MyTechJournal-Daily-Check'
    $journalMode = '--scheduled-check'
} else {
    $journalTask = 'MyTechJournal-Daily'
    $journalMode = '--publish'
}
$journalArguments = '"{0}" {1} "{2}" "{3}"' -f $journalScript,$journalMode,$journalGit,$journalCodex
$journalAction = New-ScheduledTaskAction -Execute $journalNode -Argument $journalArguments -WorkingDirectory $PSScriptRoot
$journalPrincipal = New-ScheduledTaskPrincipal -UserId $journalUser -LogonType Interactive -RunLevel Limited
$journalSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 40)
$journalOptions = @{
    TaskName = $journalTask
    Action = $journalAction
    Principal = $journalPrincipal
    Settings = $journalSettings
    Description = 'My Tech Journal'
    Force = $true
}
if (-not $Test) {
    $journalOptions.Trigger = @(
        (New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.AddHours(6)))
        (New-ScheduledTaskTrigger -AtLogOn -User $journalUser)
    )
}
Register-ScheduledTask @journalOptions
