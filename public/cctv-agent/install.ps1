# 포포하우스 매장 CCTV - 노트북 연결 프로그램 설치 (Windows PowerShell 5.1 이상)
#
# 포포하우스 -> 더보기 -> 매장 CCTV 화면의 '연결 명령'을 PowerShell에 붙여 넣으면 이 파일을 받아 실행해요.
#   $popoCode='연결코드'; ... iex (이 파일)
# 하는 일: 연결 코드 확인 -> ffmpeg(영상 도구) 받기 -> 카메라 IP·계정 묻고 화면 한 장 받아 보기
#          -> 설정 저장 -> 중계 프로그램(popo-cctv.ps1) 받기 -> 시작프로그램 등록 -> 켜기.
# 카메라 비밀번호·연결 열쇠는 이 노트북에만, 윈도우 사용자 암호화(DPAPI)로 저장해요. 서버로 안 보내요.
# 지우기: $popoCode='remove' 로 실행하면 시작프로그램·폴더를 지워요.

& {
  param([string]$Code)

  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $Dir = Join-Path $env:LOCALAPPDATA 'PopoCCTV'
  $CfgPath = Join-Path $Dir 'config.json'
  $Ffmpeg = Join-Path $Dir 'ffmpeg.exe'
  $Agent = Join-Path $Dir 'popo-cctv.ps1'
  $Lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'PopoHouse CCTV.lnk'
  $PsExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $Conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'

  function Say([string]$t, [string]$c = 'Gray') { Write-Host $t -ForegroundColor $c }
  function Yes([string]$a) { return ($a -match '^\s*(y|yes|ㅛ|예|네|응)\s*$') }
  function Ask([string]$q, [string]$def = '') {
    $p = $q
    if ($def) { $p = $q + ' (엔터 = ' + $def + ')' }
    $a = Read-Host $p
    if (-not $a) { $a = $def }
    return ([string]$a).Trim()
  }
  function Ask-Secret([string]$q) {
    $s = Read-Host $q -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
  }
  function Protect-Text([string]$s) { return (ConvertFrom-SecureString (ConvertTo-SecureString $s -AsPlainText -Force)) }
  function Hide-Secret([string]$t) { return ($t -replace 'rtsp://[^@\s"]*@', 'rtsp://') }
  function Rtsp-Url([string]$ip, [string]$user, [string]$pass, [string]$stream) {
    return ('rtsp://' + [Uri]::EscapeDataString($user) + ':' + [Uri]::EscapeDataString($pass) + '@' + $ip + ':554/' + $stream)
  }
  function Explain([string]$t) {
    $t = Hide-Secret $t
    if ($t -match '401|Unauthorized') { return '카메라 계정 아이디나 비밀번호가 맞지 않아요. Tapo 앱 -> 카메라 -> 설정(톱니) -> 고급 설정 -> 카메라 계정에서 확인해 주세요.' }
    if ($t -match '404|Not Found') { return '카메라 영상 주소가 맞지 않아요. Tapo 카메라가 맞는지 확인해 주세요.' }
    if ($t -match '453|503|Not Enough Bandwidth|Service Unavailable') { return '카메라를 동시에 보는 곳이 너무 많아요. Tapo 앱 화면을 닫고 다시 해 주세요.' }
    if ($t -match 'timed out|Connection refused|No route|unreachable|Host is down|-138|-10060|-10061|-10065') { return '카메라에 연결이 안 돼요. 카메라가 켜져 있는지, 노트북과 같은 공유기(와이파이)인지, IP가 맞는지 확인해 주세요.' }
    $line = @(($t -split "`n") | Where-Object { $_.Trim() }) | Select-Object -First 1
    if (-not $line) { return '카메라 영상을 받지 못했어요.' }
    return ('카메라 영상을 받지 못했어요: ' + (Hide-Secret $line))
  }
  function Test-Camera([string]$url) {
    $out = Join-Path $Dir 'test.jpg'
    $err = Join-Path $Dir 'test-err.txt'
    Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
    $argLine = '-hide_banner -loglevel error -nostdin -rtsp_transport tcp -timeout 8000000 -i "' + $url + '" -an -frames:v 1 -q:v 5 -y "' + $out + '"'
    $res = $null
    try {
      $p = Start-Process -FilePath $Ffmpeg -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardError $err
      # 5.1은 이 경우 프로세스 손잡이를 놓아 버려요 -> 붙잡아 둬야 WaitForExit·Kill이 엉뚱한 프로그램을 보지 않아요
      try { [void]$p.Handle } catch {}
      if (-not $p.WaitForExit(25000)) {
        try { $p.Kill(); [void]$p.WaitForExit(3000) } catch {}
        $res = @{ ok = $false; why = '카메라가 25초 동안 답이 없어요. 카메라 IP를 확인해 주세요.' }
      }
    } catch {
      $res = @{ ok = $false; why = ('노트북에서 영상 도구(ffmpeg)를 켜지 못했어요. 백신 프로그램이 막았는지 확인해 주세요. (' + (Hide-Secret $_.Exception.Message) + ')') }
    }
    if (-not $res) {
      Start-Sleep -Milliseconds 200
      if ((Test-Path -LiteralPath $out) -and (Get-Item -LiteralPath $out).Length -gt 1000) {
        $res = @{ ok = $true; size = (Get-Item -LiteralPath $out).Length }
      } else {
        $text = ''
        try { $text = [IO.File]::ReadAllText($err) } catch {}
        $res = @{ ok = $false; why = (Explain $text) }
      }
    }
    # 오류 글엔 카메라 주소(비밀번호 포함)가 들어 있을 수 있어서 남기지 않아요
    Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
    return $res
  }
  # 같은 공유기 안 기기의 기기 주소(MAC) - 노트북 프로그램이 카메라 IP가 바뀌었을 때 이 카메라만 찾게 해요
  function Get-Mac([string]$ip) {
    try {
      $n = Get-NetNeighbor -IPAddress $ip -ErrorAction SilentlyContinue | Where-Object { $_.LinkLayerAddress } | Select-Object -First 1
      if ($n) {
        $x = ([string]$n.LinkLayerAddress -replace '[^0-9A-Fa-f]', '').ToUpper()
        if ($x.Length -eq 12 -and $x -ne '000000000000' -and $x -ne 'FFFFFFFFFFFF') { return $x }
      }
    } catch {}
    return ''
  }
  function Agent-Pids {
    try {
      return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
          Where-Object { $_.CommandLine -like '*popo-cctv*' -and $_.ProcessId -ne $PID } | ForEach-Object { [int]$_.ProcessId })
    } catch { return @() }
  }
  function Stop-Agent {
    foreach ($id in @(Agent-Pids)) { try { Stop-Process -Id $id -Force } catch {} }
    try {
      Get-Process ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Dir) } |
        ForEach-Object { try { $_.Kill() } catch {} }
    } catch {}
  }
  function Rpc($c, [string]$name, [string]$json) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    return Invoke-RestMethod -Method Post -Uri ($c.u.TrimEnd('/') + '/rest/v1/rpc/' + $name) -Headers @{ apikey = $c.k } -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 20
  }
  function Download-Text([string]$url) {
    $wc = New-Object Net.WebClient
    $wc.Headers['Cache-Control'] = 'no-cache'
    return ([Text.Encoding]::UTF8.GetString($wc.DownloadData($url))).TrimStart([char]0xFEFF)
  }

  Say ''
  Say '=== 포포하우스 매장 CCTV 연결 ===' Magenta

  # 붙여 넣은 명령엔 연결 열쇠가 들어 있어요 -> PowerShell 기록 파일에 남지 않게 지워요
  try {
    $hp = (Get-PSReadLineOption).HistorySavePath
    if ($hp -and (Test-Path -LiteralPath $hp)) {
      $lines = [IO.File]::ReadAllLines($hp)
      $keepLines = @($lines | Where-Object { $_ -notmatch 'popoCode' })
      if ($keepLines.Count -ne $lines.Count) { [IO.File]::WriteAllLines($hp, [string[]]$keepLines) }
    }
  } catch {}

  # ---- 지우기 ----
  if ($Code -eq 'remove') {
    Stop-Agent
    Remove-Item -LiteralPath $Lnk -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue
    Say '이 노트북에서 CCTV 연결 프로그램을 지웠어요. 포포하우스 화면에서 "연결 끊기"도 눌러 주세요.' Green
    return
  }

  # ---- 1. 연결 코드 ----
  if (-not $Code) { $Code = Read-Host '포포하우스 화면의 연결 코드를 붙여 넣어 주세요' }
  $c = $null
  try {
    $c = ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(([string]$Code).Trim().Trim("'").Trim('"')))) | ConvertFrom-Json
  } catch {}
  if ($c) {
    # 주소 끝에 줄바꿈·빈칸이 붙어 와도 읽을 수 있게
    $c = [pscustomobject]@{ a = ([string]$c.a).Trim().TrimEnd('/'); u = ([string]$c.u).Trim().TrimEnd('/'); k = ([string]$c.k).Trim(); t = ([string]$c.t).Trim() }
  }
  if (-not $c -or -not $c.a -or -not $c.u -or -not $c.k -or -not ($c.t -match '^[0-9a-f]{64}$') -or -not $c.u.StartsWith('https://') -or -not $c.a.StartsWith('https://')) {
    Say '연결 코드가 이상해요. 포포하우스 -> 더보기 -> 매장 CCTV에서 "연결 명령 만들기"를 다시 눌러 복사해 주세요.' Red
    return
  }
  Say '연결 코드를 확인하는 중이에요...'
  try {
    $r = Rpc $c 'cctv_agent_poll' ('{"p_token":"' + $c.t + '"}')
  } catch {
    Say ('포포하우스에 연결하지 못했어요. 인터넷 연결을 확인해 주세요. (' + $_.Exception.Message + ')') Red
    return
  }
  if (-not $r.ok) {
    Say '이 연결 코드는 이미 바뀌었거나 끊겼어요. 포포하우스 화면에서 연결 명령을 새로 만들어 주세요.' Red
    return
  }
  Say '  연결 코드 확인 완료' Green

  # ---- 2. 폴더 (예전 프로그램은 저장 직전에 멈춰요 - 중간에 그만둬도 예전 연결은 그대로) ----
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $Dir 'frames') | Out-Null

  # ---- 3. ffmpeg ----
  if (-not (Test-Path -LiteralPath $Ffmpeg)) {
    Say '영상 도구(ffmpeg)를 받는 중이에요... 약 100MB라 1~5분 걸려요. 창을 닫지 마세요.'
    $zip = Join-Path $env:TEMP 'popo-ffmpeg.zip'
    $tmp = Join-Path $env:TEMP 'popo-ffmpeg'
    $urls = @(
      'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
      'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'
    )
    $got = $false
    foreach ($u in $urls) {
      try {
        Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
        (New-Object Net.WebClient).DownloadFile($u, $zip)
        Say '  받았어요. 푸는 중이에요...'
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
        $exe = Get-ChildItem -LiteralPath $tmp -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
        if ($exe) {
          Copy-Item -LiteralPath $exe.FullName -Destination $Ffmpeg -Force
          $got = $true
        }
      } catch {
        Say ('  여기서는 못 받았어요: ' + $_.Exception.Message) Yellow
      } finally {
        Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
      }
      if ($got) { break }
    }
    if (-not $got) {
      Say 'ffmpeg를 받지 못했어요. 인터넷 연결을 확인하고 같은 명령을 다시 붙여 넣어 주세요.' Red
      return
    }
    Say '  ffmpeg 준비 완료' Green
  }

  # ---- 4. 카메라 ----
  $cams = @()
  $old = $null
  if (Test-Path -LiteralPath $CfgPath) {
    try { $old = [IO.File]::ReadAllText($CfgPath, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch {}
  }
  if ($old -and $old.cams -and @($old.cams).Count -gt 0) {
    $names = (@($old.cams) | ForEach-Object { [string]$_.name + ' ' + [string]$_.ip }) -join ', '
    if (Yes (Ask ('예전에 넣은 카메라(' + $names + ')를 그대로 쓸까요? y/n') 'y')) { $cams = @($old.cams) }
  }
  while ($cams.Count -lt 4) {
    if ($cams.Count -gt 0) {
      if (-not (Yes (Ask '카메라를 하나 더 넣을까요? y/n' 'n'))) { break }
    }
    $no = $cams.Count + 1
    Say ''
    Say ('[카메라 ' + $no + '번]') Cyan
    Say 'Tapo 앱 -> 카메라 -> 설정(톱니):'
    Say '  - IP 주소: 고급 설정 -> 네트워크(정적 IP) 화면의 IP 주소 (예: 192.168.0.13)'
    Say '  - 아이디/비밀번호: 고급 설정 -> 카메라 계정 (Tapo 로그인과 달라요)'
    $cam = $null
    for ($try = 1; $try -le 3 -and -not $cam; $try++) {
      $ip = Ask '카메라 IP 주소'
      if ($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$') {
        Say '숫자 네 묶음(예: 192.168.0.13)으로 넣어 주세요.' Yellow
        continue
      }
      $user = Ask '카메라 계정 아이디'
      $pass = Ask-Secret '카메라 계정 비밀번호 (쳐도 화면엔 안 보여요)'
      if (-not $user -or -not $pass) {
        Say '아이디와 비밀번호를 둘 다 넣어 주세요.' Yellow
        continue
      }
      Say '카메라 화면을 한 장 받아 보는 중이에요... (10초쯤)'
      $t = Test-Camera (Rtsp-Url $ip $user $pass 'stream2')
      $keep = $t.ok
      if ($t.ok) {
        Say '  카메라 화면을 받았어요!' Green
      } else {
        Say ('  ' + $t.why) Yellow
        if ($try -eq 3) { $keep = Yes (Ask '그래도 이 설정으로 저장할까요? (나중에 카메라를 켜면 될 때) y/n' 'n') }
      }
      if ($keep) {
        $def = '매장'
        if ($no -gt 1) { $def = '카메라 ' + $no }
        $name = Ask '이 카메라 이름' $def
        $mac = ''
        if ($t.ok) { $mac = Get-Mac $ip }
        $cam = [pscustomobject]@{ no = $no; name = $name; ip = $ip; mac = $mac; user = $user; pass = (Protect-Text $pass) }
      }
    }
    if (-not $cam) { break }
    $cams += $cam
  }
  if ($cams.Count -eq 0) {
    Say '카메라를 넣지 않아서 여기서 멈춰요. 같은 명령을 다시 붙여 넣으면 처음부터 해요.' Red
    return
  }

  # ---- 5. 프로그램 받기 · 저장 ----
  try {
    $agentText = Download-Text ($c.a + '/cctv-agent/popo-cctv.ps1')
  } catch {
    Say ('중계 프로그램을 받지 못했어요. 인터넷 연결을 확인하고 같은 명령을 다시 붙여 넣어 주세요. (' + $_.Exception.Message + ')') Red
    return
  }
  Stop-Agent
  $cfg = [pscustomobject]@{ v = 1; app = $c.a; url = $c.u; key = $c.k; token = (Protect-Text $c.t); cams = @($cams) }
  [IO.File]::WriteAllText($CfgPath, ($cfg | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false))
  [IO.File]::WriteAllText($Agent, $agentText, (New-Object Text.UTF8Encoding $true))

  # ---- 6. 켜기 · 시작프로그램 등록 ----
  # 윈도우 11에서 '터미널'이 기본 앱이면 -WindowStyle Hidden이 안 먹어서 까만 창이 남아요 (닫으면 꺼져요).
  # 그래서 창 없는 콘솔(conhost --headless)로 먼저 켜 보고, 이 노트북에서 안 켜지면 예전 방식으로 켜요.
  $psArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Agent + '"'
  $ways = @()
  if ((Test-Path -LiteralPath $Conhost) -and [Environment]::OSVersion.Version.Build -ge 17763) {
    $ways += [pscustomobject]@{ exe = $Conhost; args = ('--headless "' + $PsExe + '" ' + $psArgs) }
  }
  $ways += [pscustomobject]@{ exe = $PsExe; args = $psArgs }
  Say '중계 프로그램을 켜는 중이에요...'
  $way = $null
  foreach ($w in $ways) {
    Stop-Agent
    try { Start-Process -FilePath $w.exe -ArgumentList $w.args -WindowStyle Hidden } catch { continue }
    Start-Sleep -Seconds 6
    if (@(Agent-Pids).Count -gt 0) { $way = $w; break }
  }
  $lnkWay = $way
  if (-not $lnkWay) { $lnkWay = $ways[$ways.Count - 1] }
  try {
    $sh = New-Object -ComObject WScript.Shell
    $l = $sh.CreateShortcut($Lnk)
    $l.TargetPath = $lnkWay.exe
    $l.Arguments = $lnkWay.args
    $l.WorkingDirectory = $Dir
    $l.WindowStyle = 7
    $l.Description = 'PopoHouse CCTV'
    $l.Save()
  } catch {
    Say ('시작프로그램 등록이 안 됐어요 (노트북을 다시 켜면 같은 명령을 다시 붙여 넣어 주세요): ' + $_.Exception.Message) Yellow
  }
  if (-not $way) {
    Say ''
    Say ('중계 프로그램이 켜지지 않았어요. 노트북을 다시 켜 보고, 그래도 안 되면 이 파일을 보여 주세요: ' + (Join-Path $Dir 'agent.log')) Red
    return
  }

  Say ''
  Say '연결됐어요! 포포하우스 -> 더보기 -> 매장 CCTV에서 보세요.' Green
  Say '- 이 창은 닫아도 돼요. 노트북을 켜면 저절로 다시 연결돼요.'
  Say '- 노트북은 켜 두세요 (설정 -> 전원: 절전 "안 함", 덮개를 닫아도 "아무 것도 안 함").'
  Say ('- 기록 파일: ' + (Join-Path $Dir 'agent.log'))
  Say ''
} $popoCode
