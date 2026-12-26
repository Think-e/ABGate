# Serves the folder this file sits in on http://localhost:<port>/ and opens it
# in the default browser. The stand-alone package (tools/package.mjs) ships it
# next to the contents of dist/: browsers refuse module scripts and fetch() over
# file://, so the build only runs through a server, and this one needs nothing
# installed -- every Windows has PowerShell and its HttpListener. The
# http://localhost/ prefix needs no administrator rights.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File serve.ps1 [-NoOpen]
#
# -NoOpen prints the address without opening a browser. Close the window (or
# press Ctrl+C) to stop the server.

param(
    [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
$root = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$rootPrefix = $root.TrimEnd('\') + '\'

# What the build contains. Anything else goes out as application/octet-stream,
# which fetch() and the loaders accept.
$contentTypes = @{
    '.html' = 'text/html'
    '.js' = 'text/javascript'
    '.css' = 'text/css'
    '.svg' = 'image/svg+xml'
    '.png' = 'image/png'
    '.ogg' = 'audio/ogg'
    '.mp3' = 'audio/mpeg'
    '.flac' = 'audio/flac'
    '.glb' = 'model/gltf-binary'
}

function Send-File($context) {
    $response = $context.Response
    try {
        $relative = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
        if ($relative -eq '' -or $relative.EndsWith('/')) { $relative += 'index.html' }
        # Resolve the whole path first, then check: '..' segments must not
        # reach outside the package.
        $full = [IO.Path]::GetFullPath((Join-Path $root $relative))
        if (-not $full.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            $response.StatusCode = 403
        }
        elseif (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
            $response.StatusCode = 404
        }
        else {
            $bytes = [IO.File]::ReadAllBytes($full)
            $type = $contentTypes[[IO.Path]::GetExtension($full)]
            $response.ContentType = if ($type) { $type } else { 'application/octet-stream' }
            $response.Headers['Cache-Control'] = 'no-store'
            $response.ContentLength64 = $bytes.Length
            if ($context.Request.HttpMethod -ne 'HEAD') {
                $response.OutputStream.Write($bytes, 0, $bytes.Length)
            }
        }
    }
    catch {
        # A client that went away mid-transfer: drop the connection, let the
        # caller report it.
        $response.Abort()
        throw
    }
    $response.Close()
}

# Ask the OS for a port nobody holds, then claim it. Another program may take
# the port between the two, so a failed Start() is retried on a new port.
$listener = [System.Net.HttpListener]::new()
$failure = $null
for ($attempt = 0; $attempt -lt 10 -and -not $listener.IsListening; $attempt++) {
    $probe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $probe.Start()
    $port = $probe.LocalEndpoint.Port
    $probe.Stop()

    $listener.Prefixes.Add("http://localhost:$port/")
    try {
        $listener.Start()
    }
    catch {
        $failure = $_.Exception.Message
        $listener.Prefixes.Clear()
    }
}
if (-not $listener.IsListening) {
    Write-Host "Could not start the local server: $failure" -ForegroundColor Red
    Write-Host 'With Python installed, run this in the same folder instead:  python -m http.server 8000'
    Read-Host 'Press Enter to close'
    exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host "  ABGate is running:  $url" -ForegroundColor Green
Write-Host ''
Write-Host '  Keep this window open while you play.'
Write-Host '  Close this window (or press Ctrl+C) to stop.'
Write-Host ''
if (-not $NoOpen) { Start-Process $url }

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        try {
            Send-File $context
        }
        catch {
            Write-Host ("  {0} {1}: {2}" -f $context.Request.HttpMethod, $context.Request.Url.AbsolutePath, $_.Exception.Message) -ForegroundColor Yellow
        }
    }
}
finally {
    $listener.Close()
}
