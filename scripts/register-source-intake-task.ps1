[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$GoogleProject,
    [Parameter(Mandatory)][string]$ApifyProfile,
    [Parameter(Mandatory)][string]$StorageRef,
    [ValidateRange(0, 50)][int]$DailyLimit = 12,
    [datetime]$At = '06:00'
)
$ErrorActionPreference = 'Stop'
$name = 'BellLabs AI Engineer Source Intake (daily)'
$runner = Join-Path $PSScriptRoot 'source-intake-daily.ps1'
$node = & node -p 'require("node:fs").realpathSync.native(process.execPath)'
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $node)) { throw 'Node.js is required' }
$shell = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\pwsh.exe'
if (!(Test-Path -LiteralPath $shell)) { $shell = (Get-Command pwsh.exe).Source }
$params = @('-File', $runner, '-GoogleProject', $GoogleProject, '-ApifyProfile', $ApifyProfile,
    '-StorageRef', $StorageRef, '-NodePath', $node, '-DailyLimit', "$DailyLimit")
$quoted = foreach ($value in $params) {
    if ($value.Contains('"')) { throw 'Unexpected quotation mark in task argument' }
    '"{0}"' -f $value
}
$action = New-ScheduledTaskAction -Execute $shell -Argument ("-NoProfile -NonInteractive -WindowStyle Hidden " + ($quoted -join ' '))
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Description 'Stage YouTube metadata and missing transcripts in AI Engineer Storage.' -Action $action -Trigger (New-ScheduledTaskTrigger -Daily -At $At) -Settings $settings -Principal $principal -Force | Out-Null
Get-ScheduledTaskInfo -TaskName $name | Select-Object TaskName, NextRunTime, LastTaskResult
