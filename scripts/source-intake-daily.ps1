[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$GoogleProject,
    [Parameter(Mandatory)][string]$ApifyProfile,
    [Parameter(Mandatory)][string]$StorageRef,
    [ValidateRange(0, 50)][int]$DailyLimit = 12,
    [string]$NodePath = 'node.exe',
    [string]$StorageEnv = (Join-Path $PSScriptRoot '..\..\..\.secrets\aieng-db.env')
)
$ErrorActionPreference = 'Stop'
$env:AIENG_DB_REMOTE_CONFIRM = $StorageRef
$state = Join-Path $env:LOCALAPPDATA "BellLabs\ai-engineer-source-intake\$StorageRef"
[void][IO.Directory]::CreateDirectory($state)
$log = Join-Path $state ("intake-{0:yyyy-MM-dd}.log" -f (Get-Date))
function Write-RunLog([string]$Message) {
    $line = "{0:o} {1}" -f (Get-Date), $Message
    Add-Content -LiteralPath $log -Value $line -Encoding UTF8
    Write-Output $line
}
try {
    Write-RunLog 'Source intake started'
    $nodeDirectory = Split-Path -Parent (Get-Command $NodePath -CommandType Application).Source
    $env:PATH = "$nodeDirectory;$env:PATH"
    $gcloud = Join-Path $env:LOCALAPPDATA 'Google\Cloud CLI\google-cloud-sdk\bin\gcloud.cmd'
    if (!(Test-Path -LiteralPath $gcloud)) { $gcloud = (Get-Command gcloud.cmd).Source }
    $googleArgs = @('--configuration=personal', "--project=$GoogleProject", '--quiet')
    $keyName = & $gcloud services api-keys list @googleArgs '--filter=displayName=YoutubeAPI' '--format=value(name)'
    if ($LASTEXITCODE -ne 0 -or @($keyName).Count -ne 1 -or !$keyName) { throw 'Expected one YoutubeAPI key in the personal project' }
    $youtube = & $gcloud services api-keys get-key-string $keyName @googleArgs '--format=value(keyString)'
    if ($LASTEXITCODE -ne 0 -or !$youtube) { throw 'Unable to resolve the YouTube project key' }
    $apifyToken = $null
    try {
        $cli = Join-Path $env:USERPROFILE '.apify\bin\apify.cmd'
        if (!(Test-Path -LiteralPath $cli)) { $cli = (Get-Command apify.cmd).Source }
        $apifyToken = & $cli auth token --profile $ApifyProfile 2>$null
        if ($LASTEXITCODE -ne 0) { $apifyToken = $null }
    } catch {
        Write-RunLog 'Apify session unavailable. Continuing with YouTube metadata.'
    }
    $entry = Join-Path $PSScriptRoot '..\packages\source-intake\daily.mjs'
    $inputJson = @{ youtube = $youtube; apify = $apifyToken } | ConvertTo-Json -Compress
    $inputJson | & $NodePath $entry --profile $ApifyProfile --state $state --storage-env $StorageEnv --limit $DailyLimit 2>&1 |
        ForEach-Object { Write-RunLog $_.ToString() }
    $code = $LASTEXITCODE
    Write-RunLog "Source intake finished with exit code $code"
    exit $code
} catch {
    Write-RunLog $_.Exception.Message
    exit 1
}
