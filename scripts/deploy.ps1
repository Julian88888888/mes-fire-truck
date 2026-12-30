# Викладка на сервер з ноутбука.
#   .\scripts\deploy.ps1                    оновлює код з main, дані на сервері не чіпає
#   .\scripts\deploy.ps1 -ReplaceDatabase   ще й замінює базу сервера локальною
# Перед обома діями база сервера копіюється в його теку backups.
param([switch]$ReplaceDatabase)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
$server = "mc1@192.168.25.44"
$folder = "/home/mc1/mes-fire-truck"

# Зовнішні програми не зупиняють скрипт самі: після кожної перевіряємо код виходу.
function Assert-Done([string]$step) {
  if ($LASTEXITCODE -ne 0) { throw "Не вдалося: $step. Код виходу $LASTEXITCODE." }
}

if ($ReplaceDatabase) {
  Write-Host "Усі дані робочої бази на сервері буде замінено локальними."
  if ((Read-Host "Щоб продовжити, введіть: замінити") -ne "замінити") {
    Write-Host "Скасовано, нічого не змінено."
    exit 1
  }
  New-Item -ItemType Directory -Force -Path backups | Out-Null
  $file = "backups/mes-to-server.dump"
  docker compose exec -T db pg_dump -U mes -d mes -Fc -f /tmp/mes-to-server.dump
  Assert-Done "копія локальної бази"
  docker compose cp "db:/tmp/mes-to-server.dump" $file
  Assert-Done "збереження копії на диск"
  docker compose exec -T db rm -f /tmp/mes-to-server.dump
}

ssh $server "cd $folder && git pull --ff-only origin main && sh scripts/server-update.sh"
Assert-Done "оновлення коду на сервері"

if ($ReplaceDatabase) {
  scp $file "${server}:/tmp/mes-new.dump"
  Assert-Done "передавання бази на сервер"
  ssh $server "cd $folder && sh scripts/server-restore.sh /tmp/mes-new.dump"
  Assert-Done "заміна бази на сервері"
}

Write-Host "Готово. Робочий застосунок: http://192.168.25.44/  Демо: http://192.168.25.44:8080/"
