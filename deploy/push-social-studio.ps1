# Run from the Ulting repository using a terminal with normal Git and network access.
# Stages only Social Studio integration files; preserves other pending work.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
function Run-Git {
    & git @args
    if ($LASTEXITCODE -ne 0) { throw "Git command failed (exit $LASTEXITCODE)." }
}
$branch = & git branch --show-current
if ($LASTEXITCODE -ne 0 -or $branch -ne "main") { throw "Expected the Ulting main branch." }
& git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { throw "Review or unstage the existing staged changes before continuing." }
$files = @(
    ".dockerignore", ".gitignore", "DEPLOY.md", "compose.yaml",
    "backend/app/config.py", "backend/app/main.py", "backend/app/routers/social.py",
    "backend/tests/test_social.py", "deploy/reports-https.conf",
    "deploy/push-social-studio.ps1",
    "frontend/nginx.conf", "frontend/src/App.jsx", "frontend/src/layout/Shell.jsx",
    "frontend/src/lib/fr.js", "frontend/src/pages/Accounts.jsx",
    "frontend/src/pages/SocialStudio.jsx", "frontend/src/pages/social-studio.css",
    "social-studio/.dockerignore", "social-studio/Dockerfile", "social-studio/README.md",
    "social-studio/official.mjs", "social-studio/server.mjs", "social-studio/test.mjs"
)
Run-Git add -- @files
Run-Git diff --cached --check
$staged = & git diff --cached --name-only
if ($LASTEXITCODE -ne 0 -or @($staged | Where-Object { $_ -notin $files }).Count -gt 0) {
    throw "Unexpected staged file; inspect the Git index before committing."
}
Run-Git diff --cached --stat
Run-Git commit -m "Integrate ULTEx Social Studio into reports dashboard"
Run-Git push origin main
