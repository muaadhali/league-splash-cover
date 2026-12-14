<#
  Loading Screen Cover

  Covers the League of Legends loading screen with a black screen that lists each
  player's champion, and removes it the moment the game starts. It never touches
  game files or game memory: it reads the League client's local API (the same one
  Blitz, Porofessor etc. use) and draws a normal always-on-top window.

  Runs in the system tray. Right-click the tray icon and choose Exit to stop it.
  The game must use Borderless or Windowed mode (not Full Screen).

  -LaunchLeague     Also start League of Legends (through the Riot Client).
  -ExitWithLeague   Close this script once League has been closed.
  -Preview          Show the overlay on your main screen for 8 seconds with sample names.
  -Snapshot <file>  Draw the sample overlay into a PNG file and exit (for testing).
#>
param(
    [switch]$LaunchLeague,
    [switch]$ExitWithLeague,
    [switch]$Preview,
    [string]$Snapshot
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ('ScNative' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Security;
using System.Runtime.InteropServices;

public static class ScNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);

    // The League client and game use self-signed certificates on 127.0.0.1.
    // Accept those, and only those.
    public static void TrustLoopbackCertificates() {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        ServicePointManager.ServerCertificateValidationCallback = (sender, cert, chain, errors) => {
            if (errors == SslPolicyErrors.None) return true;
            var req = sender as HttpWebRequest;
            return req != null && req.RequestUri.IsLoopback;
        };
    }

    // Click-through, no taskbar button, never takes focus.
    public static void MakeOverlay(IntPtr h) {
        const int GWL_EXSTYLE = -20;
        int ex = GetWindowLong(h, GWL_EXSTYLE);
        ex |= 0x80000 /*LAYERED*/ | 0x20 /*TRANSPARENT*/ | 0x80 /*TOOLWINDOW*/ | 0x8000000 /*NOACTIVATE*/;
        SetWindowLong(h, GWL_EXSTYLE, ex);
        SetLayeredWindowAttributes(h, 0, 0, 2 /*LWA_ALPHA*/);
    }

    public static void Place(IntPtr h, int x, int y, int w, int hgt, bool visible) {
        SetWindowPos(h, new IntPtr(-1) /*TOPMOST*/, x, y, w, hgt, 0x10 /*NOACTIVATE*/);
        SetLayeredWindowAttributes(h, 0, (byte)(visible ? 255 : 0), 2);
    }

    // Move back to the top of the always-on-top windows without moving, resizing or taking focus.
    public static void Raise(IntPtr h) {
        SetWindowPos(h, new IntPtr(-1) /*TOPMOST*/, 0, 0, 0, 0, 0x1 /*NOSIZE*/ | 0x2 /*NOMOVE*/ | 0x10 /*NOACTIVATE*/);
    }

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);

    // Windows always keeps an owned window above its owner, even if the owner keeps
    // pushing itself to the front. Owner zero = no owner.
    public static void SetOwner(IntPtr h, IntPtr owner) {
        SetWindowLongPtr(h, -8 /*GWLP_HWNDPARENT*/, owner);
    }

    public static bool IsTopmost(IntPtr h) {
        return (GetWindowLong(h, -20 /*GWL_EXSTYLE*/) & 0x8 /*WS_EX_TOPMOST*/) != 0;
    }
}
'@
}

[void][ScNative]::SetProcessDPIAware()
[ScNative]::TrustLoopbackCertificates()

# ------------------------------------------------------------------ state

$script:LogFile = Join-Path $PSScriptRoot 'LoadingScreenCover.log'
$script:Auth = $null          # @{ Port; Header }
$script:Champions = @{}       # championId -> name
$script:Teams = @()           # array of arrays of @{ Champ; Player }
$script:InGamePhase = $false  # client says a game is starting or running
$script:GameLoaded = $false   # the game itself reports it has started
$script:Visible = $false
$script:GameProcWindow = [IntPtr]::Zero
$script:LastWhy = ''
$script:CoverKind = ''       # '', 'screen' or 'window': what the cover is currently over
$script:GameScreen = $null    # bounds of the monitor the game window was last on
$script:GameRunning = $false  # the game process exists
$script:Tick = 0
$script:LastPhase = ''

function Write-Log([string]$msg) {
    try { Add-Content -Path $script:LogFile -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), $msg) } catch { }
}

# ------------------------------------------------------------------ League client API

function Get-LcuAuth {
    $dirs = @()
    $ux = Get-Process LeagueClientUx -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $ux) { return $null }
    try { if ($ux.Path) { $dirs += Split-Path $ux.Path } } catch { }
    $dirs += 'C:\Riot Games\League of Legends'
    foreach ($d in $dirs) {
        $lockfile = Join-Path $d 'lockfile'
        if (-not (Test-Path $lockfile)) { continue }
        try {
            # The client keeps the file open, so open it with sharing allowed.
            $fs = [IO.File]::Open($lockfile, 'Open', 'Read', 'ReadWrite')
            $reader = New-Object IO.StreamReader($fs)
            $parts = $reader.ReadToEnd().Split(':')
            $reader.Close()
            $token = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("riot:$($parts[3])"))
            return @{ Port = $parts[2]; Header = "Basic $token" }
        } catch { }
    }
    return $null
}

function Invoke-Lcu([string]$path) {
    if (-not $script:Auth) { return $null }
    try {
        return Invoke-RestMethod -Uri "https://127.0.0.1:$($script:Auth.Port)$path" `
            -Headers @{ Authorization = $script:Auth.Header } -TimeoutSec 2 -UseBasicParsing
    } catch [System.Net.WebException] {
        if (-not $_.Exception.Response) { $script:Auth = $null }  # client gone: find it again later
        return $null
    } catch {
        return $null
    }
}

function Update-Champions {
    if ($script:Champions.Count -gt 50) { return }
    $list = Invoke-Lcu '/lol-game-data/assets/v1/champion-summary.json'
    if (-not $list) { return }
    $map = @{}
    foreach ($c in $list) { if ($c.id -ge 0) { $map[[int]$c.id] = [string]$c.name } }
    $script:Champions = $map
}

function Get-PlayerName($p) {
    foreach ($k in 'riotIdGameName', 'gameName', 'summonerName', 'name') {
        $v = $p.$k
        if ($v) { return [string]$v }
    }
    return ''
}

function Update-Teams {
    $session = Invoke-Lcu '/lol-gameflow/v1/session'
    if (-not $session -or -not $session.gameData) { return }
    $teams = @()
    foreach ($team in @($session.gameData.teamOne, $session.gameData.teamTwo)) {
        $row = @()
        foreach ($p in @($team)) {
            if (-not $p) { continue }
            $id = [int]$p.championId
            if ($id -le 0) { continue }
            $name = $script:Champions[$id]
            if (-not $name) { $name = "Champion $id" }
            $row += , @{ Champ = $name; Player = (Get-PlayerName $p) }
        }
        # Keep empty teams so each team stays in its own half of the screen
        # (Practice Tool lists only you; its bots are added in game).
        $teams += , $row
    }
    $count = 0; foreach ($row in $teams) { $count += @($row).Count }
    if ($count -gt 0) {
        # Champions in the order the client lists them, to compare with the order on the loading screen.
        $summary = ($teams | ForEach-Object { '[' + ((@($_) | ForEach-Object { $_.Champ }) -join ', ') + ']' }) -join ' vs '
        if ($summary -ne $script:LastTeamSummary) { Write-Log "Teams as the client lists them: $summary"; $script:LastTeamSummary = $summary }
        $script:Teams = $teams
    }
}

# The game clock can start a moment before the loading screen is gone, so keep covering
# until it has run this long.
$script:HideAfterGameSeconds = 2

function Get-GameTime {
    # The game's own API (no login needed) only reports a game time once the match has begun.
    try {
        $stats = Invoke-RestMethod -Uri 'https://127.0.0.1:2999/liveclientdata/gamestats' -TimeoutSec 1 -UseBasicParsing
        return [double]$stats.gameTime
    } catch {
        return -1
    }
}

function Update-GameLoaded {
    # Once the match has started, stay that way until the game ends: a missed answer
    # mid-game must not bring the cover back.
    if ($script:GameLoaded) { return }
    $t = Get-GameTime
    if ($t -ge $script:HideAfterGameSeconds) {
        Write-Log ("Game started (game clock at {0:0.0} s)" -f $t)
        $script:GameLoaded = $true
    }
}

function Update-State {
    if (-not $script:Auth) {
        $script:Auth = Get-LcuAuth
        if (-not $script:Auth) { $script:InGamePhase = $false; return }
        if ($script:Auth.Port -ne $script:LoggedPort) {
            Write-Log "Found League client on port $($script:Auth.Port)"
            $script:LoggedPort = $script:Auth.Port
        }
    }
    Update-Champions
    $phase = [string](Invoke-Lcu '/lol-gameflow/v1/gameflow-phase')
    if (-not $phase) {
        # The client didn't answer this time (it's often busy while a game starts).
        # Keep the last known state rather than dropping the cover.
        if ($script:InGamePhase) { Update-GameLoaded }
        return
    }
    if ($phase -ne $script:LastPhase) { Write-Log "Phase: $phase"; $script:LastPhase = $phase }

    $script:InGamePhase = $phase -in @('GameStart', 'InProgress', 'Reconnect')
    if ($phase -in @('ChampSelect', 'GameStart', 'InProgress', 'Reconnect')) { Update-Teams }
    if (-not $script:InGamePhase) { $script:Teams = @(); $script:GameLoaded = $false; return }

    Update-GameLoaded
}

# ------------------------------------------------------------------ drawing

function Draw-Overlay([System.Drawing.Graphics]$g, [int]$W, [int]$H) {
    $g.SmoothingMode = 'AntiAlias'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.Clear([System.Drawing.Color]::Black)

    $center = New-Object System.Drawing.StringFormat
    $center.Alignment = 'Center'
    $center.LineAlignment = 'Center'
    $center.Trimming = 'EllipsisCharacter'
    $center.FormatFlags = 'NoWrap'

    $teams = @($script:Teams)
    $players = 0; foreach ($row in $teams) { $players += @($row).Count }
    if ($players -eq 0) {
        $font = New-Object System.Drawing.Font('Segoe UI', [float]([Math]::Max(14, $H * 0.03)), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(150, 150, 150))
        $g.DrawString('Loading...', $font, $brush, (New-Object System.Drawing.RectangleF(0, 0, $W, $H)), $center)
        $font.Dispose(); $brush.Dispose()
        return
    }

    $boxFill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(14, 14, 16))
    $border = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 92, 54), [float]([Math]::Max(1, $H / 540)))
    $nameBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(216, 207, 180))
    $playerBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(130, 130, 130))

    # Like the real loading screen: one team in the top half, the other in the bottom half.
    $rowH = $H / [Math]::Max(2, $teams.Count)
    foreach ($r in 0..($teams.Count - 1)) {
        $row = @($teams[$r])
        if ($row.Count -eq 0) { continue }
        $cols = [Math]::Max(5, $row.Count)
        $gap = $W * 0.015
        $boxW = [Math]::Min($W * 0.15, ($W * 0.92 - $gap * ($cols - 1)) / $cols)
        $boxH = $rowH * 0.8
        $rowW = $boxW * $row.Count + $gap * ($row.Count - 1)
        $x0 = ($W - $rowW) / 2
        $y = $rowH * $r + ($rowH - $boxH) / 2

        $champFont = New-Object System.Drawing.Font('Segoe UI Semibold', [float]([Math]::Max(10, [Math]::Min($boxW * 0.11, $boxH * 0.08))), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $playerFont = New-Object System.Drawing.Font('Segoe UI', [float]([Math]::Max(9, [Math]::Min($boxW * 0.075, $boxH * 0.05))), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)

        foreach ($i in 0..($row.Count - 1)) {
            $p = $row[$i]
            $x = $x0 + $i * ($boxW + $gap)
            $g.FillRectangle($boxFill, [float]$x, [float]$y, [float]$boxW, [float]$boxH)
            $g.DrawRectangle($border, [float]$x, [float]$y, [float]$boxW, [float]$boxH)
            $nameRect = New-Object System.Drawing.RectangleF([float]($x + 4), [float]($y + $boxH * 0.40), [float]($boxW - 8), [float]($boxH * 0.12))
            $g.DrawString($p.Champ.ToUpper(), $champFont, $nameBrush, $nameRect, $center)
            if ($p.Player) {
                $playerRect = New-Object System.Drawing.RectangleF([float]($x + 4), [float]($y + $boxH * 0.53), [float]($boxW - 8), [float]($boxH * 0.08))
                $g.DrawString($p.Player, $playerFont, $playerBrush, $playerRect, $center)
            }
        }
        $champFont.Dispose(); $playerFont.Dispose()
    }
    $boxFill.Dispose(); $border.Dispose(); $nameBrush.Dispose(); $playerBrush.Dispose()
}

$sampleTeams = @(
    @(@{ Champ = 'Ahri'; Player = 'Player One' }, @{ Champ = 'Garen'; Player = 'Player Two' }, @{ Champ = 'Miss Fortune'; Player = 'Player Three' }, @{ Champ = 'Lee Sin'; Player = 'Player Four' }, @{ Champ = 'Lux'; Player = 'Player Five' }),
    @(@{ Champ = 'Renata Glasc'; Player = 'Player Six' }, @{ Champ = 'Darius'; Player = 'Player Seven' }, @{ Champ = "Kai'Sa"; Player = 'Player Eight' }, @{ Champ = 'Thresh'; Player = 'Player Nine' }, @{ Champ = 'Jinx'; Player = 'Player Ten' })
)

if ($Snapshot) {
    $script:Teams = $sampleTeams
    $bmp = New-Object System.Drawing.Bitmap(1600, 900)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    Draw-Overlay $g 1600 900
    $g.Dispose()
    $bmp.Save($Snapshot, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return
}

# ------------------------------------------------------------------ launching League

$script:LaunchPendingSince = $null
$script:LastLaunchAttempt = $null
$script:LastLaunchMessage = ''

function Test-LeagueClientRunning {
    return [bool](Get-Process LeagueClient, LeagueClientUx -ErrorAction SilentlyContinue)
}

function Get-RiotClientApi {
    # The Riot Client's own local API (separate from the League client's).
    $lockfile = Join-Path $env:LOCALAPPDATA 'Riot Games\Riot Client\Config\lockfile'
    if (-not (Test-Path $lockfile)) { return $null }
    try {
        $fs = [IO.File]::Open($lockfile, 'Open', 'Read', 'ReadWrite')
        $reader = New-Object IO.StreamReader($fs)
        $parts = $reader.ReadToEnd().Split(':')
        $reader.Close()
        $token = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("riot:$($parts[3])"))
        return @{ Port = $parts[2]; Header = "Basic $token" }
    } catch {
        return $null
    }
}

function Update-PendingLaunch {
    # If the Riot Client was already running, the launch option on its command line only
    # opens its window. So, until League's client appears, ask the Riot Client to launch
    # League the same way its Play button does. This fails harmlessly while you are still
    # logging in, and is retried every few seconds.
    if (-not $script:LaunchPendingSince) { return }
    if (Test-LeagueClientRunning) {
        Write-Log 'League client is running'
        $script:LaunchPendingSince = $null
        return
    }
    $now = Get-Date
    if (($now - $script:LaunchPendingSince).TotalMinutes -gt 15) {
        Write-Log 'Gave up waiting to launch League'
        $script:LaunchPendingSince = $null
        return
    }
    if (($now - $script:LaunchPendingSince).TotalSeconds -lt 6) { return }  # let the normal launch try first
    if ($script:LastLaunchAttempt -and ($now - $script:LastLaunchAttempt).TotalSeconds -lt 5) { return }
    $script:LastLaunchAttempt = $now

    $api = Get-RiotClientApi
    if (-not $api) { return }
    try {
        Invoke-RestMethod -Method Post -Uri "https://127.0.0.1:$($api.Port)/product-launcher/v1/products/league_of_legends/patchlines/live" `
            -Headers @{ Authorization = $api.Header } -TimeoutSec 5 -UseBasicParsing | Out-Null
        Write-Log 'Asked the Riot Client to launch League'
        $script:LaunchPendingSince = $null
    } catch {
        $msg = "Launch not possible yet: $($_.Exception.Message)"
        if ($msg -ne $script:LastLaunchMessage) { Write-Log $msg; $script:LastLaunchMessage = $msg }
    }
}

function Start-League {
    if (Test-LeagueClientRunning) { Write-Log 'League client already running'; return }
    $script:LaunchPendingSince = Get-Date
    # Same as Riot's League shortcut: start the Riot Client and ask it to launch League.
    $riotClient = 'C:\Riot Games\Riot Client\RiotClientServices.exe'
    try {
        $installs = Get-Content 'C:\ProgramData\Riot Games\RiotClientInstalls.json' -Raw | ConvertFrom-Json
        foreach ($p in @($installs.rc_live, $installs.rc_default)) {
            if ($p -and (Test-Path $p)) { $riotClient = $p; break }
        }
    } catch { }
    if (-not (Test-Path $riotClient)) {
        [void][System.Windows.Forms.MessageBox]::Show("Could not find the Riot Client at`n$riotClient", 'Loading Screen Cover')
        $script:LaunchPendingSince = $null
        return
    }
    Start-Process -FilePath $riotClient -ArgumentList '--launch-product=league_of_legends', '--launch-patchline=live'
    Write-Log 'Started the Riot Client'
}

$mutex = New-Object System.Threading.Mutex($false, $(if ($Preview) { 'Local\LeagueLoadingScreenCoverPreview' } else { 'Local\LeagueLoadingScreenCover' }))
if (-not $mutex.WaitOne(0)) {
    # The cover is already running: just launch League, then quit.
    if ($LaunchLeague) {
        Start-League
        while ($script:LaunchPendingSince) { Start-Sleep -Seconds 1; Update-PendingLaunch }
    }
    return
}

if (-not $Preview) {
    Set-Content -Path $script:LogFile -Value ("{0:yyyy-MM-dd HH:mm:ss} Started" -f (Get-Date)) -ErrorAction SilentlyContinue
}
if ($LaunchLeague) { Start-League }

# ------------------------------------------------------------------ window

$script:StartedAt = Get-Date
$script:SeenLeague = $false
$script:LeagueGoneSince = $null

function Test-ShouldExit {
    # League counts as running while its client or the game is open. The client briefly
    # closes during some updates, so wait a minute before deciding it's really gone.
    $running = [bool](Get-Process LeagueClient, LeagueClientUx, 'League of Legends' -ErrorAction SilentlyContinue)
    if ($running) {
        $script:SeenLeague = $true
        $script:LeagueGoneSince = $null
        return $false
    }
    if (-not $script:SeenLeague) {
        # Never started (for example the Riot Client login was closed): give up after 15 minutes.
        return ((Get-Date) - $script:StartedAt).TotalMinutes -gt 15
    }
    if (-not $script:LeagueGoneSince) { $script:LeagueGoneSince = Get-Date }
    return ((Get-Date) - $script:LeagueGoneSince).TotalSeconds -gt 60
}

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = 'None'
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.BackColor = [System.Drawing.Color]::Black
$form.Text = 'Loading Screen Cover'
$form.Bounds = New-Object System.Drawing.Rectangle(0, 0, 10, 10)
$form.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'NonPublic,Instance').SetValue($form, $true, $null)
$form.Add_Paint({ param($s, $e) Draw-Overlay $e.Graphics $s.ClientSize.Width $s.ClientSize.Height })
$handle = $form.Handle
[ScNative]::MakeOverlay($handle)
$form.Show()

$script:Form = $form
$script:LastBounds = ''

$script:Owner = [IntPtr]::Zero

# Measuring the real loading screen's card layout: while a file named capture-loading-screen
# exists next to this script, the cover is left out of screen pictures and two pictures of
# each loading screen are saved in loading-screenshots. The cover stays on screen as usual.
$script:ShotFlag = Join-Path $PSScriptRoot 'capture-loading-screen'
$script:ShotDir = Join-Path $PSScriptRoot 'loading-screenshots'
$script:ShotsTaken = 0
$script:WindowCoverSince = Get-Date

function Save-LoadingShot($r) {
    try {
        $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
        [void](New-Item -ItemType Directory -Force $script:ShotDir)
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)), [System.Drawing.CopyPixelOperation]::SourceCopy)
        $g.Dispose()
        $file = Join-Path $script:ShotDir ("{0:yyyy-MM-dd_HH-mm-ss}_{1}x{2}_{3}.png" -f (Get-Date), $w, $h, $script:ShotsTaken)
        $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        Write-Log "Saved loading screen picture: $file"
    } catch {
        Write-Log "Couldn't save loading screen picture: $($_.Exception.Message)"
    }
}

# $owner: the game window to stay above, or zero while there is none.
function Set-Overlay([bool]$show, [int]$x, [int]$y, [int]$w, [int]$h, [IntPtr]$owner = [IntPtr]::Zero) {
    if (-not $show) { $owner = [IntPtr]::Zero }
    if ($owner -ne $script:Owner) {
        [ScNative]::SetOwner($script:Form.Handle, $owner)
        $script:Owner = $owner
    }
    if ($show) {
        $bounds = "$x,$y,$w,$h"
        if ($bounds -ne $script:LastBounds -or -not $script:Visible) {
            [ScNative]::Place($script:Form.Handle, $x, $y, $w, $h, $true)
            $script:LastBounds = $bounds
            $script:Form.Invalidate()
        } else {
            # The game puts itself in front when it takes focus; get back on top of it.
            [ScNative]::Raise($script:Form.Handle)
        }
        $script:Visible = $true
    } elseif ($script:Visible) {
        [ScNative]::Place($script:Form.Handle, 0, 0, 10, 10, $false)
        $script:LastBounds = ''
        $script:Visible = $false
    }
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = [System.Drawing.SystemIcons]::Application
$tray.Text = 'League Loading Screen Cover'
$menu = New-Object System.Windows.Forms.ContextMenuStrip
[void]$menu.Items.Add('Exit', $null, {
    $script:Timer.Stop()
    $tray.Visible = $false
    $tray.Dispose()
    $script:Form.Close()
    [System.Windows.Forms.Application]::ExitThread()
})
$tray.ContextMenuStrip = $menu
$tray.Visible = $true

$script:PreviewUntil = $null
if ($Preview) {
    $script:Teams = $sampleTeams
    $script:PreviewUntil = (Get-Date).AddSeconds(8)
}

$script:Timer = New-Object System.Windows.Forms.Timer
$script:Timer.Interval = 100
$script:Timer.Add_Tick({
    try {
        if ($script:PreviewUntil) {
            if ((Get-Date) -gt $script:PreviewUntil) { $menu.Items[0].PerformClick(); return }
            $scr = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
            Set-Overlay $true $scr.X $scr.Y $scr.Width $scr.Height
            return
        }

        # Ask the client about once a second; check the game window ten times a second,
        # so the cover is up as soon as the game window appears.
        $script:Tick++
        if ($script:Tick % 10 -eq 1) {
            if ($ExitWithLeague -and (Test-ShouldExit)) {
                Write-Log 'League closed; exiting'
                $menu.Items[0].PerformClick()
                return
            }
            Update-PendingLaunch
            Update-State
            if ($script:Visible) { $script:Form.Invalidate() }  # player list may have filled in
            # Also find the game window through the game's process, in case its window
            # class or title isn't the one expected.
            $script:GameProcWindow = [IntPtr]::Zero
            $script:GameRunning = $false
            if ($script:InGamePhase -and -not $script:GameLoaded) {
                $gp = Get-Process 'League of Legends' -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($gp) { $script:GameRunning = $true; $script:GameProcWindow = $gp.MainWindowHandle }
            }
        }

        $show = $false
        $why = ''
        if ($script:InGamePhase -and -not $script:GameLoaded) {
            $game = [ScNative]::FindWindow('RiotWindowClass', [NullString]::Value)
            if ($game -eq [IntPtr]::Zero) { $game = [ScNative]::FindWindow([NullString]::Value, 'League of Legends (TM) Client') }
            if ($game -eq [IntPtr]::Zero) { $game = $script:GameProcWindow }
            $r = New-Object ScNative+RECT
            if ($game -eq [IntPtr]::Zero) { $why = 'game window not found yet' }
            elseif (-not [ScNative]::IsWindowVisible($game)) { $why = 'game window not visible yet' }
            elseif ([ScNative]::IsIconic($game)) { $why = 'game window minimized' }
            else {
                [void][ScNative]::GetWindowRect($game, [ref]$r)
                if (($r.Right - $r.Left) -gt 100) {
                    $show = $true
                    if ($script:CoverKind -ne 'window') {
                        Write-Log ("Cover shown over game window at {0},{1} size {2}x{3} (game always-on-top: {4})" -f $r.Left, $r.Top, ($r.Right - $r.Left), ($r.Bottom - $r.Top), [ScNative]::IsTopmost($game))
                        $script:CoverKind = 'window'
                        $script:GameScreen = [System.Windows.Forms.Screen]::FromHandle($game).Bounds
                        $script:WindowCoverSince = Get-Date
                        $script:ShotsTaken = 0
                        if (Test-Path $script:ShotFlag) {
                            # Leave the cover out of screen pictures, so they show the real loading screen.
                            [void][ScNative]::SetWindowDisplayAffinity($script:Form.Handle, 0x11 <# WDA_EXCLUDEFROMCAPTURE #>)
                        }
                    }
                    Set-Overlay $true $r.Left $r.Top ($r.Right - $r.Left) ($r.Bottom - $r.Top) $game
                    if ((Test-Path $script:ShotFlag) -and $script:ShotsTaken -lt 2) {
                        $secs = ((Get-Date) - $script:WindowCoverSince).TotalSeconds
                        if ($secs -ge (3 * ($script:ShotsTaken + 1))) {
                            $script:ShotsTaken++
                            Save-LoadingShot $r
                        }
                    }
                } else { $why = 'game window too small' }
            }
            # The game is starting but its window isn't ready: cover the whole screen it will
            # use, so the first seconds of a short loading screen aren't missed.
            if (-not $show -and $script:GameRunning) {
                $scr = if ($script:GameScreen) { $script:GameScreen } else { [System.Windows.Forms.Screen]::PrimaryScreen.Bounds }
                $show = $true
                if ($script:CoverKind -ne 'screen') {
                    Write-Log "Cover shown over the whole screen ($why)"
                    $script:CoverKind = 'screen'
                }
                # Already stay above the game window if it exists, so it can't show through
                # the moment it grows to full size.
                Set-Overlay $true $scr.X $scr.Y $scr.Width $scr.Height $game
            }
        }
        if (-not $show) { $script:CoverKind = '' }
        if ($why -and $why -ne $script:LastWhy) { Write-Log "Game window: $why" }
        $script:LastWhy = $why
        if (-not $show) {
            if ($script:Visible) { Write-Log 'Cover hidden' }
            Set-Overlay $false 0 0 0 0
        }
    } catch {
        Write-Log "Error: $($_.Exception.Message)"
    }
})
$script:Timer.Start()

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
