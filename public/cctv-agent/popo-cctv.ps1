# 포포하우스 매장 CCTV 중계 프로그램 - 매장 노트북에서 늘 켜 둬요 (Windows PowerShell 5.1 이상)
#
# 하는 일: 포포하우스에서 관리자가 CCTV 화면을 보고 있을 때만 Tapo 카메라(RTSP)를 ffmpeg로 읽어
#          1초에 한 장씩 사진을 Supabase(cctv_agent_frame)로 올려요. 안 볼 땐 3초마다 물어보기만 해요(cctv_agent_poll).
# 녹화·저장 안 해요: 사진은 보낸 뒤 바로 지워요. 소리는 받지 않아요 (CCTV 녹음은 법으로 금지).
# 카메라 IP가 바뀌면(공유기 재시작 등) 같은 공유기 안에서 카메라를 다시 찾아요.
# 설정: 같은 폴더 config.json (install.ps1이 만들어요. 카메라 비밀번호·연결 열쇠는 윈도우 사용자 암호화 DPAPI)
# 기록: 같은 폴더 agent.log (비밀번호·열쇠는 남기지 않아요)
# 새 버전: 6시간마다 포포하우스에서 이 파일을 받아 아래 $Version이 다르면(문법 검사 통과 시) 바꿔서 다시 켜요.

$Version = '2026.12.05-1'

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$Dir = $PSScriptRoot
if (-not $Dir) { $Dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$CfgPath = Join-Path $Dir 'config.json'
$Ffmpeg = Join-Path $Dir 'ffmpeg.exe'
$FramesDir = Join-Path $Dir 'frames'
$LogFile = Join-Path $Dir 'agent.log'
$ErrFile = Join-Path $Dir 'ffmpeg-err.txt'
$Self = Join-Path $Dir 'popo-cctv.ps1'
$PsExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

function Log([string]$msg) {
  try {
    if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt 1MB) {
      Move-Item -LiteralPath $LogFile -Destination ($LogFile + '.old') -Force
    }
    $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' ' + $msg + [Environment]::NewLine
    [IO.File]::AppendAllText($LogFile, $line, [Text.Encoding]::UTF8)
  } catch {}
}

# ---- 한 번에 하나만 ----
$Mutex = New-Object Threading.Mutex($false, 'Local\PopoCCTV')
$owned = $false
# 예전 프로그램이 갑자기 꺼졌으면(AbandonedMutex) 예외가 나도 이제 우리 차례예요
try { $owned = $Mutex.WaitOne(20000) } catch { $owned = $true }
if (-not $owned) { exit }

# ---- 도우미 ----
function Unprotect-Text([string]$s) {
  $ss = ConvertTo-SecureString $s
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function Hide-Secret([string]$t) { return ($t -replace 'rtsp://[^@\s"]*@', 'rtsp://') }
function Rtsp-Url([string]$ip, [string]$user, [string]$pass, [string]$stream) {
  return ('rtsp://' + [Uri]::EscapeDataString($user) + ':' + [Uri]::EscapeDataString($pass) + '@' + $ip + ':554/' + $stream)
}
function Is-NetError([string]$t) { return ($t -match 'timed out|Connection refused|No route|unreachable|Host is down|-138|-10060|-10061|-10065') }
function Explain([string]$t) {
  if ($t -match '401|Unauthorized') { return '카메라 계정 아이디나 비밀번호가 맞지 않아요 (Tapo 앱 -> 카메라 설정 -> 고급 설정 -> 카메라 계정). 바꿨다면 노트북에서 연결 명령을 다시 실행해 주세요.' }
  if ($t -match '404|Not Found') { return '카메라 영상 주소가 맞지 않아요.' }
  if ($t -match '453|503|Not Enough Bandwidth|Service Unavailable') { return '카메라를 동시에 보는 곳이 너무 많아요. 잠시 뒤 다시 연결할게요.' }
  if (Is-NetError $t) { return '카메라에 연결이 안 돼요. 카메라 전원·와이파이를 확인해 주세요 (IP가 바뀌었으면 찾아보는 중이에요).' }
  $line = @(($t -split "`n") | Where-Object { $_.Trim() }) | Select-Object -First 1
  if (-not $line) { return '카메라 영상이 끊겼어요. 다시 연결하는 중이에요.' }
  $line = Hide-Secret ([string]$line).Trim()
  if ($line.Length -gt 120) { $line = $line.Substring(0, 120) }
  return ('카메라 영상을 받지 못했어요: ' + $line)
}
function J([string]$s) {
  if ($null -eq $s) { return 'null' }
  return (ConvertTo-Json $s -Compress)
}

# ---- 설정 ----
$Cfg = $null
$Token = $null
while (-not $Cfg) {
  try {
    $Cfg = [IO.File]::ReadAllText($CfgPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
    $Token = Unprotect-Text ([string]$Cfg.token)
    if ($Token -notmatch '^[0-9a-f]{64}$') { throw '연결 열쇠 모양이 이상해요' }
  } catch {
    $Cfg = $null
    Log ('설정을 읽지 못했어요 (설치 명령을 다시 실행해 주세요): ' + $_.Exception.Message)
    Start-Sleep -Seconds 60
  }
}
$PassCache = @{}
function Get-Cams { return @($Cfg.cams) }
function Find-Cam([int]$no) {
  $c = Get-Cams | Where-Object { [int]$_.no -eq $no } | Select-Object -First 1
  if (-not $c) { $c = Get-Cams | Select-Object -First 1 }
  return $c
}
function Get-Pass($cam) {
  $k = [string]$cam.no
  if (-not $PassCache.ContainsKey($k)) { $PassCache[$k] = Unprotect-Text ([string]$cam.pass) }
  return $PassCache[$k]
}
function Save-Config {
  try { [IO.File]::WriteAllText($CfgPath, ($Cfg | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false)) } catch { Log ('설정 저장 실패: ' + $_.Exception.Message) }
}

$camInfo = @(Get-Cams | ForEach-Object { @{ no = [int]$_.no; name = [string]$_.name } })
$InfoJson = ConvertTo-Json @{ v = $Version; host = [string]$env:COMPUTERNAME; cams = $camInfo } -Depth 4 -Compress

function Rpc([string]$name, [string]$json) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method Post -Uri ([string]$Cfg.url + '/rest/v1/rpc/' + $name) -Headers @{ apikey = [string]$Cfg.key } -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 20
}

# ---- 상태 ----
$script:Proc = $null
$script:ProcCam = 0
$script:ProcHd = $false
$script:ProcAt = [DateTime]::MinValue
$script:LastSent = ''
$script:LastFrameAt = [DateTime]::MinValue
$script:Watch = $false
$script:WantCam = 1
$script:WantHd = $false
$script:ErrText = ''
$script:InfoSent = $false
$script:Fails = 0
$script:NextStart = [DateTime]::MinValue
$script:NextScan = [DateTime]::MinValue
$script:NextPoll = [DateTime]::MinValue
$script:NextUpdate = (Get-Date).AddMinutes(1)
$script:Rejected = $false
$script:LastErr = ''
$script:LastErrAt = [DateTime]::MinValue

function Clear-Frames {
  Get-ChildItem -LiteralPath $FramesDir -Filter '*.jpg' -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
  }
}
function Stop-Ffmpeg {
  if ($script:Proc) {
    try {
      if (-not $script:Proc.HasExited) {
        $script:Proc.Kill()
        [void]$script:Proc.WaitForExit(3000)
      }
    } catch {}
  }
  $script:Proc = $null
  Clear-Frames
}
function Start-Ffmpeg($cam, [bool]$hd) {
  Stop-Ffmpeg
  $pass = Get-Pass $cam
  if ($hd) { $stream = 'stream1'; $vf = 'fps=1,scale=1280:-2'; $q = 7 } else { $stream = 'stream2'; $vf = 'fps=1'; $q = 8 }
  $url = Rtsp-Url ([string]$cam.ip) ([string]$cam.user) $pass $stream
  # -t 900: 혹시 이 프로그램이 멈춰도 ffmpeg가 15분 뒤엔 저절로 끝나게
  $argLine = '-hide_banner -loglevel error -nostdin -rtsp_transport tcp -timeout 8000000 -i "' + $url + '" -an -sn -dn -vf ' + $vf + ' -q:v ' + $q + ' -t 900 -f image2 "' + (Join-Path $FramesDir 'f%06d.jpg') + '"'
  Remove-Item -LiteralPath $ErrFile -Force -ErrorAction SilentlyContinue
  try {
    $script:Proc = Start-Process -FilePath $Ffmpeg -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardError $ErrFile
  } catch {
    $script:Proc = $null
    $script:ErrText = '노트북에서 영상 도구(ffmpeg)를 켜지 못했어요. 노트북에서 연결 명령을 다시 실행해 주세요.'
    $script:NextStart = (Get-Date).AddSeconds(30)
    Log ('ffmpeg 시작 실패: ' + $_.Exception.Message)
    return
  }
  $script:ProcCam = [int]$cam.no
  $script:ProcHd = $hd
  $script:ProcAt = Get-Date
  $script:LastSent = ''
  $script:LastFrameAt = Get-Date
  Log ('카메라 ' + $cam.no + '번 켜요 (' + $stream + ')')
}
function Read-Err {
  try { return [IO.File]::ReadAllText($ErrFile) } catch { return '' }
}
# ffmpeg가 아직 쓰는 중일 수 있어서 같이 열 수 있게 열고, 처음(FFD8)·끝(FFD9)이 맞을 때만 다 된 사진으로 봐요
function Read-Jpeg([string]$path) {
  try {
    $fs = [IO.FileStream]::new($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
    try {
      $len = [int]$fs.Length
      if ($len -lt 1000 -or $len -gt 590000) { return $null }
      $buf = New-Object byte[] $len
      $read = 0
      while ($read -lt $len) {
        $n = $fs.Read($buf, $read, $len - $read)
        if ($n -le 0) { break }
        $read += $n
      }
      if ($read -ne $len) { return $null }
      if ($buf[0] -ne 0xFF -or $buf[1] -ne 0xD8 -or $buf[$len - 2] -ne 0xFF -or $buf[$len - 1] -ne 0xD9) { return $null }
      return , $buf
    } finally { $fs.Dispose() }
  } catch { return $null }
}
function Apply-Want($r) {
  $script:Watch = [bool]$r.watch
  if ($null -ne $r.cam) { $script:WantCam = [int]$r.cam }
  $script:WantHd = [bool]$r.hd
}
function Poll {
  $body = '{"p_token":"' + $Token + '","p_error":' + (J $script:ErrText)
  if (-not $script:InfoSent) { $body += ',"p_agent":' + $InfoJson }
  $body += '}'
  return (Rpc 'cctv_agent_poll' $body)
}
function Test-Camera([string]$url) {
  $out = Join-Path $Dir 'test.jpg'
  $err = Join-Path $Dir 'test-err.txt'
  Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
  $argLine = '-hide_banner -loglevel error -nostdin -rtsp_transport tcp -timeout 5000000 -i "' + $url + '" -an -frames:v 1 -q:v 8 -y "' + $out + '"'
  $p = Start-Process -FilePath $Ffmpeg -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardError $err
  if (-not $p.WaitForExit(15000)) { try { $p.Kill() } catch {} }
  Start-Sleep -Milliseconds 200
  $good = (Test-Path -LiteralPath $out) -and (Get-Item -LiteralPath $out).Length -gt 1000
  Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
  return $good
}
# 카메라 IP가 바뀌었을 때: 노트북과 같은 공유기(/24) 안에서 554 포트가 열린 곳을 찾아 같은 계정으로 확인해요
function Find-Camera($cam) {
  try {
    $pass = Get-Pass $cam
    $known = @(Get-Cams | ForEach-Object { [string]$_.ip })
    $mine = @([Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
        Where-Object { $_.OperationalStatus -eq 'Up' } |
        ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
        Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } |
        ForEach-Object { $_.Address.ToString() } |
        Where-Object { $_ -notlike '127.*' -and $_ -notlike '169.254.*' })
    foreach ($ip in $mine) {
      $prefix = (($ip -split '\.')[0..2]) -join '.'
      Log ('카메라 ' + $cam.no + '번을 ' + $prefix + '.x 에서 찾는 중')
      $probes = New-Object System.Collections.ArrayList
      for ($i = 1; $i -le 254; $i++) {
        $addr = $prefix + '.' + $i
        if ($known -contains $addr -or $addr -eq $ip) { continue }
        $tc = New-Object Net.Sockets.TcpClient
        [void]$probes.Add([pscustomobject]@{ addr = $addr; tc = $tc; task = $tc.ConnectAsync($addr, 554) })
      }
      Start-Sleep -Milliseconds 2000
      $open = @()
      foreach ($p in $probes) {
        if ($p.task.Status -eq 'RanToCompletion') { $open += $p.addr }
        try { $p.tc.Close() } catch {}
      }
      foreach ($addr in $open) {
        if (Test-Camera (Rtsp-Url $addr ([string]$cam.user) $pass 'stream2')) {
          Log ('카메라 ' + $cam.no + '번 IP가 바뀌어서 새로 찾았어요: ' + $cam.ip + ' -> ' + $addr)
          $cam.ip = $addr
          Save-Config
          return $true
        }
      }
    }
  } catch { Log ('카메라 찾기 실패: ' + $_.Exception.Message) }
  return $false
}
# 가장 새로 다 된 사진 하나를 보내고, 나머지는 지워요 (맨 마지막 파일은 ffmpeg가 쓰는 중일 수 있어 남겨요)
function Send-Newest($cam) {
  $files = @(Get-ChildItem -LiteralPath $FramesDir -Filter 'f*.jpg' -ErrorAction SilentlyContinue | Sort-Object Name)
  if ($files.Count -eq 0) { return }
  $pick = $null
  $bytes = $null
  $stop = [Math]::Max(0, $files.Count - 2)
  for ($i = $files.Count - 1; $i -ge $stop; $i--) {
    if ($files[$i].Name -eq $script:LastSent) { break }
    $b = Read-Jpeg $files[$i].FullName
    if ($b) { $pick = $files[$i]; $bytes = $b; break }
  }
  for ($i = 0; $i -lt $files.Count - 1; $i++) {
    Remove-Item -LiteralPath $files[$i].FullName -Force -ErrorAction SilentlyContinue
  }
  if (-not $pick) { return }
  $script:LastSent = $pick.Name
  $script:LastFrameAt = Get-Date
  $script:Fails = 0
  $script:ErrText = ''
  $b64 = [Convert]::ToBase64String($bytes)
  $r = Rpc 'cctv_agent_frame' ('{"p_token":"' + $Token + '","p_cam":' + [int]$cam.no + ',"p_jpeg":"' + $b64 + '"}')
  if ($r.ok) {
    Apply-Want $r
    $script:NextPoll = (Get-Date).AddSeconds(5)
  }
}
function Pump {
  $cam = Find-Cam $script:WantCam
  if (-not $cam) {
    $script:ErrText = '노트북에 카메라 설정이 없어요. 설치 명령을 다시 실행해 주세요.'
    return
  }
  $p = $script:Proc
  if ($p -and -not $p.HasExited -and ($script:ProcCam -ne [int]$cam.no -or $script:ProcHd -ne $script:WantHd)) {
    Stop-Ffmpeg
    $p = $null
    $script:NextStart = Get-Date
  }
  if ($p -and $p.HasExited) {
    $text = Read-Err
    $script:Proc = $null
    Clear-Frames
    if (((Get-Date) - $script:ProcAt).TotalSeconds -lt 880) {
      $script:Fails++
      $script:ErrText = Explain $text
      Log ('카메라 ' + $cam.no + '번: ' + $script:ErrText)
      $script:NextStart = (Get-Date).AddSeconds([Math]::Min(30, 3 * $script:Fails))
      if ($script:Fails -ge 2 -and (Is-NetError $text) -and (Get-Date) -ge $script:NextScan) {
        $script:NextScan = (Get-Date).AddMinutes(10)
        if (Find-Camera $cam) { $script:NextStart = Get-Date }
      }
    } else {
      $script:NextStart = Get-Date
    }
  }
  if (-not $script:Proc) {
    if ((Get-Date) -ge $script:NextStart) { Start-Ffmpeg $cam $script:WantHd }
    return
  }
  Send-Newest $cam
  if (((Get-Date) - $script:LastFrameAt).TotalSeconds -gt 25) {
    Log '카메라 화면이 25초 동안 안 와서 다시 연결해요'
    $script:ErrText = '카메라 화면이 멈췄어요. 다시 연결하는 중이에요.'
    $script:Fails++
    Stop-Ffmpeg
    $script:NextStart = (Get-Date).AddSeconds(3)
  }
}
function Check-Update {
  if (-not $Cfg.app) { return }
  try {
    $wc = New-Object Net.WebClient
    $wc.Headers['Cache-Control'] = 'no-cache'
    $text = ([Text.Encoding]::UTF8.GetString($wc.DownloadData([string]$Cfg.app + '/cctv-agent/popo-cctv.ps1'))).TrimStart([char]0xFEFF)
    $m = [regex]::Match($text, "\`$Version = '([^']+)'")
    if (-not $m.Success) { return }
    $v = $m.Groups[1].Value
    if ($v -eq $Version) { return }
    $errs = $null
    [void][Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$errs)
    if ($errs -and $errs.Count -gt 0) {
      Log ('새 버전 ' + $v + '에 문법 오류가 있어서 그대로 둬요')
      return
    }
    [IO.File]::WriteAllText($Self, $text, (New-Object Text.UTF8Encoding $true))
    Log ('새 버전으로 바꿔요: ' + $Version + ' -> ' + $v)
    Stop-Ffmpeg
    Start-Process -FilePath $PsExe -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Self + '"') -WindowStyle Hidden
    try { $Mutex.ReleaseMutex() } catch {}
    exit
  } catch { Log ('새 버전 확인 실패: ' + $_.Exception.Message) }
}

# ---- 시작 ----
New-Item -ItemType Directory -Force -Path $FramesDir | Out-Null
try {
  Get-Process ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Dir) } | ForEach-Object { try { $_.Kill() } catch {} }
} catch {}
Clear-Frames
Log ('시작 ' + $Version + ' · 카메라 ' + @(Get-Cams).Count + '대')

while ($true) {
  try {
    $now = Get-Date
    if ($now -ge $script:NextUpdate -and -not $script:Watch) {
      $script:NextUpdate = $now.AddHours(6)
      Check-Update
    }
    if ($now -ge $script:NextPoll) {
      $r = Poll
      if (-not $r.ok) {
        if (-not $script:Rejected) { Log '연결 코드가 바뀌었거나 끊겼어요 - 포포하우스에서 연결 명령을 새로 만들어 이 노트북에서 다시 실행해 주세요' }
        $script:Rejected = $true
        $script:Watch = $false
        Stop-Ffmpeg
        $script:NextPoll = $now.AddSeconds(60)
        Start-Sleep -Seconds 5
        continue
      }
      if ($script:Rejected) { Log '다시 연결됐어요' }
      $script:Rejected = $false
      $script:InfoSent = $true
      $wasWatching = $script:Watch
      Apply-Want $r
      if ($script:Watch -and -not $wasWatching) { Log '보는 사람이 있어요' }
      if ($script:Watch) { $script:NextPoll = $now.AddSeconds(5) } else { $script:NextPoll = $now.AddSeconds(3) }
    }
    if (-not $script:Watch) {
      if ($script:Proc) {
        Stop-Ffmpeg
        Log '보는 사람이 없어서 카메라를 껐어요'
      }
      $script:ErrText = ''
      $script:Fails = 0
      Start-Sleep -Milliseconds 700
      continue
    }
    Pump
    Start-Sleep -Milliseconds 250
  } catch {
    # 인터넷이 끊겼을 때 같은 말을 3초마다 쓰지 않게 (5분에 한 번)
    $msg = Hide-Secret $_.Exception.Message
    if ($msg -ne $script:LastErr -or (Get-Date) -ge $script:LastErrAt.AddMinutes(5)) {
      Log ('오류: ' + $msg)
      $script:LastErr = $msg
      $script:LastErrAt = Get-Date
    }
    $script:NextPoll = (Get-Date).AddSeconds(5)
    Start-Sleep -Seconds 3
  }
}
