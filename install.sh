#!/usr/bin/env bash
# Instala y deja corriendo el bot como servicio en Debian/Raspberry Pi.
# Uso: bash install.sh   (ejecutar como tu usuario normal, no como root)
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "Ejecuta este script como tu usuario normal, no como root." >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_USER="$(id -un)"
NODE_BIN=""

echo "==> Revisando Node.js"
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo "==> Instalando Node 20"
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
NODE_BIN="$(command -v node)"
echo "Node $(node -v) en $NODE_BIN"

echo "==> Instalando dependencias"
cd "$APP_DIR"
npm install --omit=dev

if [ ! -s "$APP_DIR/.env" ]; then
  echo "==> Token del bot (no se muestra al escribirlo)"
  read -r -s -p "Pega el token y presiona Enter: " TOKEN
  echo
  if [ -z "$TOKEN" ]; then
    echo "El token está vacío, abortando." >&2
    exit 1
  fi
  printf 'TOKEN=%s\n' "$TOKEN" > "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
else
  echo "==> Ya existe .env, se conserva"
fi

echo "==> Creando servicio systemd"
sudo tee /etc/systemd/system/bot-dds.service >/dev/null <<EOF
[Unit]
Description=Bot Discord BDO
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN server.js
Restart=always
RestartSec=10
MemoryMax=300M

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now bot-dds
sleep 5

echo "==> Listo. Últimas líneas del log:"
journalctl -u bot-dds -n 15 --no-pager
echo
echo "Debe aparecer: Bot conectado. Para seguir el log: journalctl -u bot-dds -f"
