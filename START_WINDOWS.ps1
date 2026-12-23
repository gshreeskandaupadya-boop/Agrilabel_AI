$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (!(Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env. Edit GEMINI_API_KEY there to activate AI, then run this script again (or continue offline)."
  exit 0
}
npm.cmd ci
if ($LASTEXITCODE -ne 0) {
  Write-Error "npm ci failed. Stop old project terminals; extract into a fresh non-OneDrive folder and retry. Server not started."
  exit 1
}
npm.cmd run dev
exit $LASTEXITCODE
