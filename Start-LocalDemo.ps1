[CmdletBinding()]
param(
    [ValidateSet('Start', 'Status', 'Stop')]
    [string]$Action = 'Start'
)

$ErrorActionPreference = 'Stop'
$origin = 'https://localhost:44883'
$localSettings = [ordered]@{
    PPDK_SITE = $origin
    PPDK_BIND_ADDRESS = '127.0.0.1'
    PPDK_HTTP_PORT = '44880'
    PPDK_HTTPS_PORT = '44883'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) {
        throw 'Install and start Docker Desktop before running this command.'
    }
    docker --context desktop-linux info --format '{{.OSType}}' | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw 'Start Docker Desktop with Linux containers and wait for the engine to be ready.'
    }
    if (-not (Test-Path -LiteralPath '.env.local')) {
        if ($Action -ne 'Start') {
            throw 'Run the Start action first to set up the local demo.'
        }
        $settings = Get-Content -LiteralPath '.env.example' -Raw
        $settings = $settings -replace '(?m)^PPDK_SITE=[^\r\n]*\r?\n', ''
        $project = 'ppdk-laptop-' + [Guid]::NewGuid().ToString('N').Substring(0, 12)
        $settings += "`r`nPPDK_LOCAL_PROJECT=$project`r`n"
        foreach ($key in $localSettings.Keys) {
            $settings += "$key=$($localSettings[$key])`r`n"
        }
        [IO.File]::WriteAllText((Join-Path $PSScriptRoot '.env.local'), $settings)
    }
    $configured = Get-Content -LiteralPath '.env.local'
    $projectEntry = @($configured -cmatch '^PPDK_LOCAL_PROJECT=ppdk-laptop-[a-f0-9]{12}$')
    if ($projectEntry.Count -ne 1) {
        throw 'Restore the PPDK_LOCAL_PROJECT entry from the original .env.local for this installation.'
    }
    $project = $projectEntry[0].Split('=', 2)[1]
    $compose = @('--context', 'desktop-linux', 'compose', '--env-file', '.env.local',
        '--project-name', $project, '--file', 'compose.yaml')
    foreach ($key in $localSettings.Keys) {
        $inherited = [Environment]::GetEnvironmentVariable($key)
        if ($configured -cnotcontains "$key=$($localSettings[$key])" -or
            ($inherited -and $inherited -cne $localSettings[$key])) {
            throw "Restore the packaged local setting for $key in .env.local and in this PowerShell session."
        }
    }

    switch ($Action) {
        'Status' {
            docker @compose ps --all
            if ($LASTEXITCODE -ne 0) { throw 'Could not read the local demo status.' }
        }
        'Stop' {
            docker @compose stop
            if ($LASTEXITCODE -ne 0) { throw 'Could not stop the local demo.' }
            Write-Host 'Local demo stopped. Students and reports are saved.'
        }
        'Start' {
            docker @compose up -d
            if ($LASTEXITCODE -ne 0) { throw 'Could not start the local demo services.' }
            $summary = docker @compose run --rm -T demo-init
            if ($LASTEXITCODE -ne 0) { throw 'Demo initialization failed. Review the output and run Start again.' }
            $result = $summary | ConvertFrom-Json
            if ($result.status -ne 'ready' -or $result.students -ne 16 -or $result.confirmedPractices -ne 4) {
                throw 'Initialization did not confirm the expected demo students and sample reports.'
            }
            docker @compose cp 'gateway:/data/caddy/pki/authorities/local/root.crt' './ppdk-local-root.crt'
            if ($LASTEXITCODE -ne 0) { throw 'Could not export the local HTTPS certificate. Run Start again.' }
            Write-Host "Docker project: $project."
            Write-Host "Ready. Demo students: $($result.students). New: $($result.created). Reused: $($result.reused)."
            Write-Host "Open $origin/login in Chrome or Edge after following the certificate step in LOCAL-WINDOWS.md."
            Write-Host 'For a fresh local demo, use the teacher login in LOCAL-WINDOWS.md.'
        }
    }
} catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    exit 1
} finally {
    Pop-Location
}
