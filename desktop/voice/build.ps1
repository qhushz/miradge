$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Out = Join-Path $Root "..\resources\voice"
$Work = Join-Path $env:RUNNER_TEMP "miradge-voice-build"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
python -m PyInstaller --noconfirm --clean --onefile --console --name miradge-voice --distpath $Out --workpath (Join-Path $Work "work") --specpath $Work --collect-all faster_whisper --collect-all ctranslate2 --collect-all av --collect-all tokenizers --collect-all huggingface_hub --collect-all sounddevice --collect-all vosk --collect-all keyboard (Join-Path $Root "worker.py")
$Binary = Join-Path $Out "miradge-voice.exe"
if (-not (Test-Path $Binary)) { throw "The MIRADGE offline voice executable was not produced." }
Write-Host "Built offline voice engine: $Binary"
