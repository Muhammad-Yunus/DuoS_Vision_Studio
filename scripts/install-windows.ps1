# ==============================================================================
# DuoS Vision Studio - Windows Host + WSL 2 On-Demand Toolchain Installer
# Architecture:
#   - Express / Node.js / SQLite / Vite run NATIVELY on Windows.
#   - NO background daemon/service runs inside WSL 2.
#   - Express invokes Linux SDK compilers on demand via: wsl.exe -d <Distro> -- ...
#
# Usage (PowerShell):
#   powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
# Options:
#   -DryRun            Log all planned actions without modifying the system
#   -Distro <name>     Target WSL 2 distro (default: prefer Ubuntu-22.04)
#   -SdkDir <wslPath>  Milk-V Duo SDK V2 path inside WSL (default: ~/milkv-duo-sdk)
#   -SkipSdk           Skip Milk-V Duo SDK V2 clone inside WSL 2
#   -SkipSdkBuild      Skip compiling Milk-V Duo S SDK V2 libraries
#   -SkipTpuMlir       Skip installing TPU-MLIR 1.7 Python 3.10 venv (~/tpu_env)
#   -TpuMlirOnly       Install/verify only TPU-MLIR 1.7 venv inside WSL 2
#   -TpuEnvDir <path>  Override TPU-MLIR venv directory inside WSL 2
#   -BuildFullOs       Run full OS/image build (build_all) instead of modular SDK libs
#   -SkipNpm           Skip Windows npm dependency installation
#   -Help              Show usage
# ==============================================================================
[CmdletBinding()]
param(
    [switch]$DryRun,
    [string]$Distro = "",
    [string]$SdkDir = "",
    [switch]$SkipSdk,
    [switch]$SkipSdkBuild,
    [switch]$SkipTpuMlir,
    [switch]$TpuMlirOnly,
    [string]$TpuEnvDir = "",
    [switch]$BuildFullOs,
    [switch]$SkipNpm,
    [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

if ($Help) {
    Get-Content $PSCommandPath | Select-Object -First 22 | ForEach-Object { Write-Host $_ }
    exit 0
}

$ScriptDir = Split-Path -Parent $PSCommandPath
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir '..')).Path
$LogDir = Join-Path $RepoRoot 'logs'
if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
$Timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$LogFile = Join-Path $LogDir "install-windows-$Timestamp.log"
$TranscriptFile = Join-Path $LogDir "install-windows-$Timestamp.transcript.log"

Start-Transcript -Path $TranscriptFile -Append | Out-Null

function Write-Log {
    param(
        [ValidateSet('INFO', 'OK', 'WARN', 'ERROR', 'CMD', 'DRY-RUN')]
        [string]$Level,
        [string]$Message
    )
    $line = "[{0}] [{1}] {2}" -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'), $Level, $Message
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
    switch ($Level) {
        'ERROR'   { Write-Host $line -ForegroundColor Red }
        'WARN'    { Write-Host $line -ForegroundColor Yellow }
        'OK'      { Write-Host $line -ForegroundColor Green }
        'DRY-RUN' { Write-Host $line -ForegroundColor Cyan }
        default   { Write-Host $line }
    }
}

function Test-CommandExists {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Install-WingetPackage {
    param(
        [string]$CommandName,
        [string]$PackageId
    )
    if (Test-CommandExists $CommandName) {
        $resolved = (Get-Command $CommandName).Source
        Write-Log OK "Found existing '$CommandName' -> $resolved"
        return
    }
    if (-not (Test-CommandExists 'winget')) {
        throw "Missing '$CommandName' and 'winget' is not available. Install '$PackageId' manually."
    }
    $wingetArgs = @('install', '--id', $PackageId, '--exact', '--accept-source-agreements', '--accept-package-agreements')
    if ($DryRun) {
        Write-Log DRY-RUN "winget $($wingetArgs -join ' ')"
        return
    }
    Write-Log CMD "winget $($wingetArgs -join ' ')"
    & winget @wingetArgs
    if ($LASTEXITCODE -ne 0) {
        throw "winget failed installing $PackageId (exit=$LASTEXITCODE)."
    }
    # Refresh PATH in current PowerShell session
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    Write-Log OK "Installed package $PackageId"
}

function Convert-WinPathToWsl {
    param([string]$WinPath)
    $normalized = $WinPath -replace '\\', '/'
    if ($normalized -match '^([A-Za-z]):/(.*)$') {
        $drive = $Matches[1].ToLower()
        $rest = $Matches[2]
        return "/mnt/$drive/$rest"
    }
    throw "Cannot convert non-drive Windows path to WSL path: $WinPath"
}

function Get-InstalledWslDistros {
    if (-not (Test-CommandExists 'wsl.exe')) { return @() }
    try {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $raw = & wsl.exe -l -q 2>$null
        $exit = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
    } catch {
        return @()
    }
    if ($exit -ne 0 -or -not $raw) { return @() }
    $list = @()
    foreach ($line in $raw) {
        $clean = ($line -replace "`0", '').Trim()
        if ($clean -and $clean -match '^[A-Za-z0-9._-]+$') {
            $list += $clean
        }
    }
    return $list
}

try {
    $validateWslDir = {
        param([string]$Label, [string]$Val)
        if (-not $Val) { return }
        if ($Val -in @('/', '/usr', '/bin', '/etc', '/var', '/home', '/root', '/tmp', '/opt')) {
            throw "Refusing unsafe $Label value: '$Val'"
        }
        if ($Val -match '[\s''"`\$;&|]') {
            throw "Refusing $Label containing whitespace or special shell characters: '$Val'"
        }
    }
    & $validateWslDir '-SdkDir' $SdkDir
    & $validateWslDir '-TpuEnvDir' $TpuEnvDir

    Write-Log INFO "================================================================="
    Write-Log INFO "DuoS Vision Studio - Windows Host + WSL 2 Toolchain Installer"
    Write-Log INFO "Repo root  : $RepoRoot"
    Write-Log INFO "Log file   : $LogFile"
    Write-Log INFO "Transcript : $TranscriptFile"
    Write-Log INFO "Flags      : DryRun=$DryRun | SkipSdk=$SkipSdk | SkipSdkBuild=$SkipSdkBuild | SkipTpuMlir=$SkipTpuMlir | TpuMlirOnly=$TpuMlirOnly | BuildFullOs=$BuildFullOs | SkipNpm=$SkipNpm"
    Write-Log INFO "Overrides  : Distro=$(if ($Distro) { $Distro } else { '(auto)' }) | SdkDir=$(if ($SdkDir) { $SdkDir } else { '~/milkv-duo-sdk' }) | TpuEnvDir=$(if ($TpuEnvDir) { $TpuEnvDir } else { '~/tpu_env' })"
    Write-Log INFO "================================================================="

    # 1. Native Windows host dependencies (reuse existing if found)
    Write-Log INFO "Step 1/5: Checking native Windows host dependencies..."
    Install-WingetPackage -CommandName 'git' -PackageId 'Git.Git'

    if (Test-CommandExists 'node') {
        $nodeVer = (& node -v).Trim()
        $major = [int](($nodeVer -replace '^v', '').Split('.')[0])
        if ($major -ge 20) {
            Write-Log OK "Found existing Node.js $nodeVer"
        } else {
            Write-Log WARN "Node.js $nodeVer is < v20; installing OpenJS.NodeJS.LTS..."
            Install-WingetPackage -CommandName '__force_upgrade_node__' -PackageId 'OpenJS.NodeJS.LTS'
        }
    } else {
        Install-WingetPackage -CommandName 'node' -PackageId 'OpenJS.NodeJS.LTS'
    }

    Install-WingetPackage -CommandName 'ssh' -PackageId 'Microsoft.OpenSSH.Beta'
    Install-WingetPackage -CommandName 'ffprobe' -PackageId 'Gyan.FFmpeg'

    # 2. Check / install WSL 2 (no background daemon!)
    Write-Log INFO "Step 2/5: Checking WSL 2 availability..."
    $hasWsl = Test-CommandExists 'wsl.exe'
    if (-not $hasWsl) {
        $targetDistro = if ($Distro) { $Distro } else { 'Ubuntu-22.04' }
        if ($DryRun) {
            Write-Log DRY-RUN "wsl.exe --install -d $targetDistro --no-launch"
        } else {
            Write-Log WARN "WSL 2 is not installed. Installing WSL 2 with $targetDistro..."
            Write-Log CMD "wsl.exe --install -d $targetDistro --no-launch"
            & wsl.exe --install -d $targetDistro --no-launch
            Write-Log WARN "Reboot Windows to finish enabling WSL 2, then re-run this script."
            exit 3010
        }
    }

    $installedDistros = @(Get-InstalledWslDistros)
    if ($Distro) {
        if ($Distro -notmatch '^[A-Za-z0-9._-]+$') {
            throw "Invalid WSL distro name: '$Distro'"
        }
        $selectedDistro = $Distro
    } else {
        $ubuntu22 = $installedDistros | Where-Object { $_ -eq 'Ubuntu-22.04' } | Select-Object -First 1
        $ubuntuMatch = $installedDistros | Where-Object { $_ -like 'Ubuntu*' } | Select-Object -First 1
        if ($ubuntu22) {
            $selectedDistro = $ubuntu22
        } elseif ($ubuntuMatch) {
            $selectedDistro = $ubuntuMatch
        } elseif ($installedDistros.Count -gt 0) {
            $selectedDistro = $installedDistros[0]
        } else {
            $selectedDistro = 'Ubuntu-22.04'
        }
    }

    if ($installedDistros -notcontains $selectedDistro) {
        if ($DryRun) {
            Write-Log DRY-RUN "wsl.exe --install -d $selectedDistro --no-launch"
        } else {
            Write-Log INFO "WSL distro '$selectedDistro' not found. Installing..."
            Write-Log CMD "wsl.exe --install -d $selectedDistro --no-launch"
            & wsl.exe --install -d $selectedDistro --no-launch
            Write-Log WARN "Launch '$selectedDistro' once to create your Linux user (or reboot if prompted), then re-run this script."
            exit 3010
        }
    } else {
        Write-Log OK "Using existing WSL distro: $selectedDistro"
    }

    # Ensure distro runs on WSL 2
    if (-not $DryRun) {
        $listVerbose = (& wsl.exe -l -v 2>$null | Out-String) -replace "`0", ''
        if ($listVerbose -match "(?m)^\*?\s*$([regex]::Escape($selectedDistro))\s+\S+\s+1\s*$") {
            Write-Log WARN "Distro '$selectedDistro' is on WSL 1. Upgrading to WSL 2..."
            Write-Log CMD "wsl.exe --set-version $selectedDistro 2"
            & wsl.exe --set-version $selectedDistro 2
        }
    }

    # 3. Delegate Linux SDK/toolchain setup to scripts/install-linux.sh --sdk-only inside WSL 2
    Write-Log INFO "Step 3/5: Installing/verifying Milk-V Duo SDK V2 & toolchains inside WSL 2 ($selectedDistro)..."
    $wslRepoRoot = Convert-WinPathToWsl $RepoRoot
    $wslScriptDir = "$wslRepoRoot/scripts"
    $wslScript = "$wslScriptDir/install-linux.sh"
    $commonArgs = @('--yes')
    if ($DryRun) { $commonArgs += '--dry-run' }
    if ($SkipSdk) { $commonArgs += '--skip-sdk' }
    if ($SkipSdkBuild) { $commonArgs += '--skip-sdk-build' }
    if ($SkipTpuMlir) { $commonArgs += '--skip-tpu-mlir' }
    if ($TpuMlirOnly) { $commonArgs += '--tpu-mlir-only' }
    if ($TpuEnvDir) { $commonArgs += @('--tpu-env-dir', $TpuEnvDir) }
    if ($BuildFullOs) { $commonArgs += '--build-full-os' }
    if ($SdkDir) { $commonArgs += @('--sdk-dir', $SdkDir) }
    $esc = { param([string]$s) "'" + ($s -replace "'", "'\''") + "'" }

    $aptArgs = @('--apt-only') + $commonArgs
    $sdkArgs = @('--sdk-only', '--skip-apt') + $commonArgs

    $aptCmd = "TMP_SH=`$(mktemp /tmp/duos-install-root.XXXXXX.sh); trap 'rm -f `"`$TMP_SH`"' EXIT; tr -d '\r' < $(& $esc $wslScript) > `"`$TMP_SH`" && DUOS_REPO_ROOT=$(& $esc $wslRepoRoot) DUOS_SCRIPT_DIR=$(& $esc $wslScriptDir) bash `"`$TMP_SH`" $(($aptArgs | ForEach-Object { & $esc $_ }) -join ' ')"
    $sdkCmd = "TMP_SH=`$(mktemp /tmp/duos-install-user.XXXXXX.sh); trap 'rm -f `"`$TMP_SH`"' EXIT; tr -d '\r' < $(& $esc $wslScript) > `"`$TMP_SH`" && DUOS_REPO_ROOT=$(& $esc $wslRepoRoot) DUOS_SCRIPT_DIR=$(& $esc $wslScriptDir) bash `"`$TMP_SH`" $(($sdkArgs | ForEach-Object { & $esc $_ }) -join ' ')"

    $invokeWslStream = {
        param([string[]]$WslArgList, [string]$PhaseLabel)
        $outList = New-Object System.Collections.Generic.List[string]
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $prevErrPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & wsl.exe @WslArgList 2>&1 | ForEach-Object {
                $rawLine = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { [string]$_ }
                foreach ($seg in ($rawLine -split "\r?\n")) {
                    $clean = $seg.TrimEnd("`r")
                    [Console]::WriteLine($clean)
                    Add-Content -Path $LogFile -Value $clean -Encoding UTF8
                    [void]$outList.Add($clean)
                }
            }
            $exitCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevErrPref
            $sw.Stop()
        }
        $elapsedSec = [Math]::Round($sw.Elapsed.TotalSeconds, 1)
        if ($exitCode -ne 0) {
            Write-Log ERROR "WSL $PhaseLabel failed after ${elapsedSec}s (exit=$exitCode)."
            $tailLines = @($outList | Select-Object -Last 20)
            if ($tailLines.Count -gt 0) {
                Write-Log ERROR "Last $($tailLines.Count) line(s) from WSL $PhaseLabel:"
                foreach ($tl in $tailLines) {
                    Write-Log ERROR "  | $tl"
                }
            }
            throw "WSL $PhaseLabel failed (exit=$exitCode). Full trace: $LogFile | Transcript: $TranscriptFile"
        }
        Write-Log OK "WSL $PhaseLabel finished in ${elapsedSec}s (exit=0)."
        return $outList
    }

    $parsedSdkDir = $SdkDir
    $parsedBigCc = ''
    $parsedLittleCc = ''
    $parsedSdcc = ''
    $parsedTpuEnvDir = $TpuEnvDir
    $parsedTpuMlirReady = '0'
    $parsedTpuMlirStatus = if ($SkipTpuMlir) { 'skipped' } else { 'unknown' }
    $parsedTpuMlirError = ''
    if ($DryRun -and ($installedDistros -notcontains $selectedDistro)) {
        Write-Log DRY-RUN "wsl.exe -d $selectedDistro -u root -- bash <temp>/install-linux.sh $($aptArgs -join ' ')"
        Write-Log DRY-RUN "wsl.exe -d $selectedDistro -- bash <temp>/install-linux.sh $($sdkArgs -join ' ')"
    } else {
        # Phase 3a: Install system apt packages (incl. patchelf & ca-certificates) via WSL root user
        Write-Log INFO "Step 3a/5: Installing Linux prerequisite packages (incl. patchelf for TPU-MLIR) inside WSL 2 as root..."
        Write-Log CMD "wsl.exe -d $selectedDistro -u root -- install-linux.sh $($aptArgs -join ' ')"
        [void](& $invokeWslStream @('-d', $selectedDistro, '-u', 'root', '--', 'bash', '-c', $aptCmd) 'apt setup')

        # Phase 3b: Clone SDK V2, build modular libraries & setup TPU-MLIR 1.7 venv as normal WSL default user
        Write-Log INFO "Step 3b/5: Installing/verifying Milk-V Duo SDK V2 & TPU-MLIR 1.7 venv as default WSL user..."
        Write-Log CMD "wsl.exe -d $selectedDistro -- install-linux.sh $($sdkArgs -join ' ')"
        $wslOutput = & $invokeWslStream @('-d', $selectedDistro, '--', 'bash', '-c', $sdkCmd) 'toolchain + TPU-MLIR setup'

        # Parse machine-readable summary emitted by install-linux.sh
        foreach ($line in $wslOutput) {
            if ($line -match '^DUOS_RESULT\s+(.*)$') {
                $kv = $Matches[1]
                if ($kv -match 'sdkDir=([^\s]*)')        { $parsedSdkDir = $Matches[1] }
                if ($kv -match 'bigCoreGcc=([^\s]*)')    { $parsedBigCc = $Matches[1] }
                if ($kv -match 'littleCoreGcc=([^\s]*)') { $parsedLittleCc = $Matches[1] }
                if ($kv -match 'sdcc=([^\s]*)')          { $parsedSdcc = $Matches[1] }
                if ($kv -match 'tpuEnvDir=([^\s]*)')     { $parsedTpuEnvDir = $Matches[1] }
                if ($kv -match 'tpuMlirReady=([^\s]*)')  { $parsedTpuMlirReady = $Matches[1] }
                if ($kv -match 'tpuMlirStatus=([^\s]*)') { $parsedTpuMlirStatus = $Matches[1] }
                if ($kv -match 'tpuMlirError=([^\s]*)')  { $parsedTpuMlirError = $Matches[1] }
            }
        }
    }

    # 4. Write non-secret .duos-env.json so Express on Windows invokes WSL 2 on demand
    Write-Log INFO "Step 4/5: Writing non-secret runtime bridge config (.duos-env.json)..."
    $envJsonPath = Join-Path $RepoRoot '.duos-env.json'
    $cfgObj = [ordered]@{
        execBackend   = 'wsl2'
        wslDistro     = $selectedDistro
        sdkDir        = $parsedSdkDir
        bigCoreGcc    = $parsedBigCc
        littleCoreGcc = $parsedLittleCc
        sdcc          = $parsedSdcc
        tpuEnvDir     = $parsedTpuEnvDir
        updatedAt     = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    }
    if ($DryRun) {
        Write-Log DRY-RUN "Write $envJsonPath => $($cfgObj | ConvertTo-Json -Compress)"
    } else {
        $jsonText = $cfgObj | ConvertTo-Json -Depth 4
        [System.IO.File]::WriteAllText($envJsonPath, $jsonText, (New-Object System.Text.UTF8Encoding($false)))
        Write-Log OK "Wrote $envJsonPath"
    }

    # 5. Install Windows-native npm dependencies for Express/Vite/SQLite
    Write-Log INFO "Step 5/5: Checking native Windows npm dependencies..."
    if ($SkipNpm -or $TpuMlirOnly) {
        Write-Log INFO "Skipping npm install ($(if ($TpuMlirOnly) { '-TpuMlirOnly' } else { '-SkipNpm' }))."
    } elseif (Test-Path (Join-Path $RepoRoot 'node_modules')) {
        Write-Log OK "Windows node_modules already exists (skipping redundant install)."
    } elseif ($DryRun) {
        Write-Log DRY-RUN "npm --prefix `"$RepoRoot`" ci"
    } elseif (Test-Path (Join-Path $RepoRoot 'package-lock.json')) {
        Write-Log CMD "npm --prefix `"$RepoRoot`" ci"
        & npm --prefix $RepoRoot ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed (exit=$LASTEXITCODE)" }
    } else {
        Write-Log CMD "npm --prefix `"$RepoRoot`" install"
        & npm --prefix $RepoRoot install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit=$LASTEXITCODE)" }
    }

    Write-Log INFO "================================================================="
    Write-Log OK "Windows + WSL 2 on-demand toolchain setup completed."
    Write-Log INFO "  Backend mode  : wsl2 (no WSL background daemon)"
    Write-Log INFO "  WSL distro    : $selectedDistro"
    Write-Log INFO "  SDK dir (WSL) : $parsedSdkDir"
    Write-Log INFO "  TPU-MLIR Env  : $(if ($parsedTpuEnvDir) { $parsedTpuEnvDir } else { '~/tpu_env' }) (status=$parsedTpuMlirStatus, ready=$parsedTpuMlirReady$(if ($parsedTpuMlirError) { ", error=$parsedTpuMlirError" }))"
    Write-Log INFO "  Big Core GCC  : $(if ($parsedBigCc) { $parsedBigCc } else { 'MISSING' })"
    Write-Log INFO "  Little Core   : $(if ($parsedLittleCc) { $parsedLittleCc } else { 'MISSING' })"
    Write-Log INFO "  SDCC (8051)   : $(if ($parsedSdcc) { $parsedSdcc } else { 'MISSING' })"
    Write-Log INFO "  Trace log     : $LogFile"
    Write-Log INFO "  Transcript    : $TranscriptFile"
    if (-not $DryRun -and -not $SkipTpuMlir -and $parsedTpuMlirReady -ne '1') {
        Write-Log WARN "  TPU-MLIR Note : Setup incomplete/failed ($parsedTpuMlirStatus$(if ($parsedTpuMlirError) { " / $parsedTpuMlirError" })). Check log above or retry only TPU-MLIR:"
        Write-Log WARN "    powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -TpuMlirOnly"
    }
    Write-Log INFO "  Next step     : npm run dev"
    Write-Log INFO "================================================================="
}
catch {
    Write-Log ERROR $_.Exception.Message
    Write-Log ERROR "Full trace saved to: $LogFile"
    Write-Log ERROR "Transcript saved to: $TranscriptFile"
    exit 1
}
finally {
    try { Stop-Transcript | Out-Null } catch {}
}
