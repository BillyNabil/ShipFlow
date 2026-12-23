# Local-only Windows x64 launcher. Run from a new PowerShell process.
param([ValidateSet('run','test','stop')][string]$Action='run')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$state=Join-Path $root 'var\stack'
$tools=if ($env:SF_ENGINE_DIR) { $env:SF_ENGINE_DIR } else { Join-Path $root 'var\engines' }
$mysql=Join-Path $tools 'mysql\mysql-8.4.13.1-winx64'
$redis=Join-Path $tools 'redis\Redis-8.12.2-Windows-x64-msys2'
$mq=Join-Path $tools 'mq\rabbitmq_server-4.4.2\sbin'
$erl=Join-Path $tools 'erl'

function Install-LocalEngine([string]$Name,[string]$Url,[string]$Digest,[string]$Binary) {
    if(Test-Path -LiteralPath $Binary){return}
    $archive=Join-Path $tools "$Name.zip"
    if(!(Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Digest){
        Write-Host "Mengunduh $Name untuk demo lokal..."
        & curl.exe -fsSL --retry 2 --connect-timeout 25 --output $archive $Url
        if($LASTEXITCODE -ne 0){throw "Unduhan $Name gagal."}
    }
    if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Digest){throw "SHA-256 $Name tidak sesuai."}
    Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $tools $Name) -Force
    if(!(Test-Path -LiteralPath $Binary)){throw "File $Binary tidak ada."}
}

function Test-SFPort([int]$Port) {
    $client=New-Object System.Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1',$Port); return $true } catch {return $false} finally {$client.Dispose()}
}
function Wait-SFPort([int]$Port){
    for($i=0;$i -lt 100;$i++){
        if(Test-SFPort $Port){return}
        Start-Sleep -Milliseconds 500
    }
    throw "Port $Port belum siap. Periksa log di $state."
}
function Set-SFRabbitEnv {
    $env:ERLANG_HOME=$erl
    $env:RABBITMQ_BASE="$state\mq"
    $env:RABBITMQ_CONFIG_FILE="$state\mq\rabbitmq"
    $env:RABBITMQ_NODENAME='shipflow@localhost'
    $env:ERL_EPMD_ADDRESS='127.0.0.1'
    $env:ERL_EPMD_PORT='30304'
    $env:RABBITMQ_DIST_PORT='24565'
    $env:ERL_FLAGS="+S 2:2 -setcookie $secret"
    $env:APPDATA="$state\mq"
}
function Stop-SFStack {
    $oldAppdata=$env:APPDATA
    Set-SFRabbitEnv
    if(Test-SFPort 15679){
        & "$mq\rabbitmqctl.bat" -n shipflow@localhost shutdown
    }
    if(Test-SFPort 30304){
        & "$erl\erts-16.4.0.10\bin\epmd.exe" -port 30304 -kill
    }
    $env:APPDATA=$oldAppdata
    if(Test-SFPort 16382){
        $env:REDISCLI_AUTH=$secret
        & "$redis\redis-cli.exe" -h 127.0.0.1 -p 16382 shutdown nosave
        $env:REDISCLI_AUTH=$null
    }
    if(Test-SFPort 13310){
        $env:MYSQL_PWD=$secret
        & "$mysql\bin\mysqladmin.exe" --no-defaults --host=127.0.0.1 --port=13310 --user=root shutdown
        $env:MYSQL_PWD=$null
    }
}
$secretFile=Join-Path $state 'local-password.txt'
if($Action -eq 'stop'){
    if(!(Test-Path -LiteralPath $secretFile)){throw 'Tidak ada stack di folder ini.'}
    $secret=(Get-Content -Raw -LiteralPath $secretFile).Trim()
    Stop-SFStack
    return
}
foreach($port in @(13310,16382,15679,30304,24565)){
    if(Test-SFPort $port){throw "Port $port sedang dipakai. Tutup stack lain terlebih dahulu."}
}
New-Item -ItemType Directory -Path $tools,"$state\mq","$state\redis" -Force | Out-Null
Install-LocalEngine mysql 'https://cdn.mysql.com/Downloads/MySQL-8.4/mysql-8.4.13.1-winx64.zip' 'B96B13299BD0E74DEAF543AE77D7AEA5DAC57BFAE24AE30902D8899912A43382' "$mysql\bin\mysqld.exe"
Install-LocalEngine redis 'https://github.com/redis-windows/redis-windows/releases/download/8.12.2/Redis-8.12.2-Windows-x64-msys2.zip' '885BBE7C561448D65B7330A74B173A215A9003EF6299EAF765D6E0F9F775C16A' "$redis\redis-server.exe"
Install-LocalEngine erl 'https://github.com/erlang/otp/releases/download/OTP-28.5.0.11/otp_win64_28.5.0.11.zip' 'EC976EB29B8A711D3A385CAFD1F210A4678BB81BEABA656E8E6B5EC3AE33E91C' "$erl\bin\erl.exe"
Install-LocalEngine mq 'https://github.com/rabbitmq/rabbitmq-server/releases/download/v4.4.2/rabbitmq-server-windows-4.4.2.zip' 'DEE31C532F3A8CC83AFF202D2C07F0D0C076EA4122D3164BBC2BE17CFF5F331F' "$mq\rabbitmq-server.bat"
if(!(Test-Path -LiteralPath $secretFile)){
    [guid]::NewGuid().ToString('N') | Set-Content -Encoding ascii -LiteralPath $secretFile
}
$secret=(Get-Content -LiteralPath $secretFile -Raw).Trim()
if($secret -notmatch '^[a-f0-9]{32}$'){throw 'Kredensial lokal tidak valid.'}
$env:CGO_ENABLED='0'
if(!(Test-Path -LiteralPath "$state\db\mysql")){
    Write-Host 'Menyiapkan penyimpanan MySQL lokal...'
    $init=Start-Process -FilePath "$mysql\bin\mysqld.exe" -ArgumentList @('--no-defaults','--initialize-insecure',('--basedir="'+$mysql+'"'),('--datadir="'+$state+'\db"'),'--console') -WindowStyle Hidden -RedirectStandardError "$state\init.log" -Wait -PassThru
    if($init.ExitCode -ne 0){throw "Lihat $state\init.log"}
}
@"
ALTER USER 'root'@'localhost' IDENTIFIED BY '$secret';
CREATE DATABASE IF NOT EXISTS shipflow;
CREATE DATABASE IF NOT EXISTS shipflow_test;
CREATE USER IF NOT EXISTS 'shipflow'@'localhost' IDENTIFIED BY '$secret';
GRANT ALL ON shipflow.* TO 'shipflow'@'localhost';
GRANT ALL ON shipflow_test.* TO 'shipflow'@'localhost';
"@ | Set-Content -Encoding ascii "$state\init.sql"
@"
listeners.tcp.1 = 127.0.0.1:15679
distribution.listener.interface = 127.0.0.1
default_user = shipflow
default_pass = $secret
"@ | Set-Content -Encoding ascii "$state\mq\rabbitmq.conf"
try {
    Write-Host 'Menjalankan MySQL, Redis dan RabbitMQ pada localhost...'
    Start-Process -FilePath "$mysql\bin\mysqld.exe" -ArgumentList @('--no-defaults',('--basedir="'+$mysql+'"'),('--datadir="'+$state+'\db"'),'--bind-address=127.0.0.1','--port=13310','--mysqlx=OFF',('--init-file="'+$state+'\init.sql"'),'--console') -WindowStyle Hidden -RedirectStandardOutput "$state\sqlout.log" -RedirectStandardError "$state\sqlerr.log"
    Start-Process -FilePath "$redis\redis-server.exe" -ArgumentList @('--bind','127.0.0.1','--port','16382','--requirepass',$secret) -WorkingDirectory "$state\redis" -WindowStyle Hidden -RedirectStandardOutput "$state\redisout.log" -RedirectStandardError "$state\rediserr.log"
    $before=$env:APPDATA
    Set-SFRabbitEnv
    Start-Process -FilePath "$mq\rabbitmq-server.bat" -WorkingDirectory "$state\mq" -WindowStyle Hidden -RedirectStandardOutput "$state\mqout.log" -RedirectStandardError "$state\mqerr.log"
    $env:APPDATA=$before
    Wait-SFPort 13310
    Wait-SFPort 16382
    Wait-SFPort 15679
    $env:SF_MYSQL_DSN="shipflow:$secret@tcp(127.0.0.1:13310)/shipflow?charset=utf8mb4&timeout=5s"
    $env:SF_REDIS_ADDR='127.0.0.1:16382'
    $env:SF_REDIS_PASSWORD=$secret
    $env:SF_AMQP_URL="amqp://shipflow:$secret@127.0.0.1:15679/"
    $env:SF_LISTEN='127.0.0.1:8740'
    if($Action -eq 'test'){
        $env:SF_TEST_DSN="shipflow:$secret@tcp(127.0.0.1:13310)/shipflow_test?charset=utf8mb4&timeout=5s"
        $env:SF_TEST_REDIS=$env:SF_REDIS_ADDR
        $env:SF_TEST_REDIS_PASSWORD=$secret
        $env:SF_TEST_AMQP=$env:SF_AMQP_URL
        go test -v -count=1 ./...
    } elseif(Test-Path -LiteralPath "$root\ShipFlow.exe"){
        & "$root\ShipFlow.exe"
    } else {
        go run .
    }
    $result=$LASTEXITCODE
} finally {
    Stop-SFStack
}
if($result){exit $result}
