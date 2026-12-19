# Run from Windows PowerShell with the Windows SDK and the Rust MSVC toolchain.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$messages = & cargo test --manifest-path "$root\Cargo.toml" --locked --bin KAGARI --no-run --message-format=json-render-diagnostics
if ($LASTEXITCODE -ne 0) { throw "Failed to build KAGARI tests ($LASTEXITCODE)" }
$tests = @($messages | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object {
    $_.reason -eq 'compiler-artifact' -and $_.target.name -eq 'KAGARI' -and $_.profile.test -and $_.executable
})
if ($tests.Count -ne 1) { throw "Expected one KAGARI test executable, got $($tests.Count)" }

# Hide installed AI clients and real profiles even if the preflight call is removed.
$lab = Join-Path ([IO.Path]::GetTempPath()) ("kagari-scope-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $lab
$previous = @{}
try {
    foreach ($key in 'TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE','PATH','RUST_TEST_THREADS') {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key)
        [Environment]::SetEnvironmentVariable($key, $lab)
    }
    $env:RUST_TEST_THREADS = '1'
    # run-check writes to the host. Use a child shell to capture the actual libtest results.
    $shell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $output = & $shell -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned `
        -File "$root\run-check.ps1" -Executable $tests[0].executable `
        -ArgumentList 'ask::write_scope::' 2> "$lab\stderr.txt"
    $code = $LASTEXITCODE
    $output | Write-Host
    if ((Get-Item -LiteralPath "$lab\stderr.txt").Length) {
        throw "Test stderr (exit $code): $(Get-Content -Raw -LiteralPath "$lab\stderr.txt")"
    }
    if ($code -ne 0) { throw "Write scope tests failed (exit $code)" }

    # A libtest filter that matches zero tests also exits successfully.
    $required = @(
        'blocks_explicit_external_writes_for_both_agents'
        'permits_local_writes_reads_and_completed_actions'
        'respects_execution_directory_and_unc_boundaries'
        'rejection_retains_draft_images_and_retry_without_new_run'
    )
    foreach ($name in $required) {
        if ($output -cnotcontains "test ask::write_scope::tests::$name ... ok") {
            throw "Required write scope test did not pass (missing, ignored or renamed): $name"
        }
    }
} finally {
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previous[$key])
    }
    Remove-Item -LiteralPath $lab -Recurse -Force
}
