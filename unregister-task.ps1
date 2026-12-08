param([switch]$Test)

$ErrorActionPreference = 'Stop'
$journalTask = if ($Test) { 'MyTechJournal-Daily-Check' } else { 'MyTechJournal-Daily' }
$journalExisting = Get-ScheduledTask -TaskName $journalTask -TaskPath '\' -ErrorAction SilentlyContinue
if ($journalExisting) {
    if ($journalExisting.State -eq 'Running') {
        throw 'Wait until the task finishes before unregistering it.'
    }
    Unregister-ScheduledTask -TaskName $journalTask -TaskPath '\' -Confirm:$false
}
