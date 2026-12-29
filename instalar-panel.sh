#!/usr/bin/env bash
# Instala el panel web del bot como servicio systemd (arranca solo al encender).
# Todo el texto es ASCII (sin acentos) para que se vea bien en cualquier terminal.
#
# Uso (como usuario normal, NO como root, desde la carpeta del bot):
#   bash instalar-panel.sh            # panel en el puerto 8080
#   bash instalar-panel.sh 8081       # panel en otro puerto

set -euo pipefail

BOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUERTO="${1:-8080}"
USUARIO="$(id -un)"
SERVICIO_PANEL="discord-panel"
NODE_BIN="$(command -v node || true)"
API_BOT_PUERTO="${BOT_API_PORT:-3001}"

fallo() { echo "[FALLO] $1" >&2; exit 1; }

[ "$(id -u)" != "0" ]                 || fallo "Ejecutalo como usuario normal (no root); usa sudo por dentro."
[ -f "$BOT_DIR/panel/server.js" ]     || fallo "No encuentro panel/server.js. Actualiza el bot con: git pull"
[ -f "$BOT_DIR/lib/config.js" ]       || fallo "No encuentro lib/config.js. Actualiza el bot con: git pull"
[ -n "$NODE_BIN" ]                    || fallo "Node.js no esta instalado."
[[ "$PUERTO" =~ ^[0-9]+$ ]] && [ "$PUERTO" -ge 1024 ] && [ "$PUERTO" -le 65535 ] \
                                      || fallo "El puerto debe ser un numero entre 1024 y 65535."
command -v sudo >/dev/null 2>&1       || fallo "sudo no esta instalado."

NODE_MAYOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAYOR" -ge 18 ]              || fallo "Se necesita Node 18 o superior (tienes $(node -v))."

# -- Servicio del bot (el que el panel va a controlar) ---------------------
UNIDADES="$(systemctl list-unit-files 2>/dev/null || true)"
if [ -n "${BOT_SERVICE:-}" ]; then
  SERVICIO_BOT="$BOT_SERVICE"
elif grep -q '^discord-bot\.service' <<<"$UNIDADES"; then
  SERVICIO_BOT="discord-bot"
elif grep -q '^bot-dds\.service' <<<"$UNIDADES"; then
  SERVICIO_BOT="bot-dds"
else
  fallo "No encuentro el servicio del bot (discord-bot ni bot-dds). Instalalo primero."
fi
[[ "$SERVICIO_BOT" =~ ^[A-Za-z0-9_.@-]+$ ]] || fallo "Nombre de servicio no valido."

SYSTEMCTL_BIN="$(readlink -f "$(command -v systemctl)")"

# -- Puerto libre (salvo que sea este mismo panel ya instalado) -----------
if ! systemctl is-active --quiet "$SERVICIO_PANEL" 2>/dev/null; then
  if [ -n "$(ss -H -ltn "( sport = :$PUERTO )" 2>/dev/null)" ]; then
    fallo "El puerto $PUERTO ya esta en uso. Elige otro: bash instalar-panel.sh 8081"
  fi
fi

echo "Se instalara el panel web:"
echo "  Carpeta del bot : $BOT_DIR"
echo "  Usuario         : $USUARIO"
echo "  Puerto del panel: $PUERTO"
echo "  Servicio del bot: $SERVICIO_BOT"
echo "  Node            : $NODE_BIN"
echo
echo "AVISO: sin contrasena, cualquier equipo de tu red local podra usar el panel."
echo "Para protegerlo despues: agrega PANEL_PASSWORD=tu_clave al archivo .env y reinicia $SERVICIO_PANEL."
echo
read -r -p "Continuar? (s/N) " RESP
[[ "$RESP" =~ ^[sSyY]$ ]] || { echo "Cancelado."; exit 1; }

# -- Dependencias y carpeta de datos --------------------------------------
cd "$BOT_DIR"
if [ ! -d node_modules/express ]; then
  echo "==> Instalando dependencias (npm install)"
  npm install --omit=dev --no-audit --no-fund
fi
mkdir -p "$BOT_DIR/data"
chmod 700 "$BOT_DIR/data"

# -- Permiso acotado para reiniciar SOLO el bot ----------------------------
echo "==> Creando el permiso para reiniciar el bot (solo ese comando)"
SUDOERS_TMP="$(mktemp)"
printf '%s ALL=(root) NOPASSWD: %s restart %s\n' "$USUARIO" "$SYSTEMCTL_BIN" "$SERVICIO_BOT" > "$SUDOERS_TMP"
if ! sudo visudo -cf "$SUDOERS_TMP" >/dev/null; then
  rm -f "$SUDOERS_TMP"
  fallo "La regla de sudo no paso la validacion; no se instalo nada."
fi
sudo install -m 0440 -o root -g root "$SUDOERS_TMP" /etc/sudoers.d/discord-panel
rm -f "$SUDOERS_TMP"

# -- Servicio systemd del panel ---------------------------------------------
echo "==> Creando el servicio $SERVICIO_PANEL"
sudo tee "/etc/systemd/system/${SERVICIO_PANEL}.service" >/dev/null <<EOF
[Unit]
Description=Panel web del bot de Discord
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${USUARIO}
WorkingDirectory=${BOT_DIR}
ExecStart=${NODE_BIN} panel/server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PANEL_PORT=${PUERTO}
Environment=BOT_SERVICE=${SERVICIO_BOT}
Environment=SYSTEMCTL_BIN=${SYSTEMCTL_BIN}
# Prioridad baja y tope de memoria para no afectar a Klipper (el margen es para 'npm install' al actualizar)
Nice=10
MemoryMax=350M
# (No se usa NoNewPrivileges: el panel necesita sudo para reiniciar el bot)

[Install]
WantedBy=multi-user.target
EOF

echo "==> Comprobando los archivos del servicio"
sudo systemd-analyze verify "/etc/systemd/system/${SERVICIO_PANEL}.service" 2>&1 | grep -v '^$' || true

# -- Actualizador antiguo (timer de la madrugada) ------------------------------
# El panel trae su propio actualizador (pestana "Actualizaciones"). Si los dos
# siguen activos compiten y pueden reiniciar el bot dos veces.
if systemctl is-enabled actualizar-bot.timer >/dev/null 2>&1 || systemctl is-active actualizar-bot.timer >/dev/null 2>&1; then
  echo
  echo "Se encontro el actualizador antiguo (actualizar-bot.timer)."
  echo "El panel ahora actualiza solo (a las 04:00 de Chile por defecto, configurable en la pestana Actualizaciones)."
  read -r -p "Desactivar el actualizador antiguo para que no compitan? (S/n) " R3
  if [[ ! "$R3" =~ ^[nN]$ ]]; then
    sudo systemctl disable --now actualizar-bot.timer || true
    echo "[OK] Actualizador antiguo desactivado."
  else
    echo "[AVISO] Quedan dos actualizadores activos. Puedes desactivar el antiguo luego con: sudo systemctl disable --now actualizar-bot.timer"
  fi
fi

sudo systemctl daemon-reload
sudo systemctl enable --now "$SERVICIO_PANEL"
sudo systemctl restart "$SERVICIO_PANEL"
sleep 4

# -- Verificacion -------------------------------------------------------------
echo
if curl -s --max-time 5 "http://127.0.0.1:${PUERTO}/api/estado" | grep -q '"servicio"'; then
  echo "[OK] El panel responde."
else
  echo "[AVISO] El panel no respondio. Ultimas lineas del registro:"
  sudo journalctl -u "$SERVICIO_PANEL" -n 20 --no-pager || true
  exit 1
fi

# El bot debe estar corriendo la version nueva (la que trae la API interna del panel)
if curl -s --max-time 3 "http://127.0.0.1:${API_BOT_PUERTO}/internal/status" | grep -q '"conectado"'; then
  echo "[OK] El bot ya usa la version con panel."
else
  echo "[AVISO] El bot todavia no responde a la API del panel (usa la version anterior o esta detenido)."
  read -r -p "Reiniciar el bot ahora para aplicar la version nueva? (s/N) " R2
  if [[ "$R2" =~ ^[sSyY]$ ]]; then
    sudo systemctl restart "$SERVICIO_BOT"
    echo "Esperando 12 segundos a que el bot se conecte..."
    sleep 12
    if curl -s --max-time 3 "http://127.0.0.1:${API_BOT_PUERTO}/internal/status" | grep -q '"conectado"'; then
      echo "[OK] El bot respondio con la version nueva."
    else
      echo "[AVISO] El bot aun no responde. Revisa: sudo journalctl -u $SERVICIO_BOT -n 30 --no-pager"
    fi
  fi
fi

echo
echo "Panel instalado. Abrelo desde cualquier equipo de tu red:"
for IP in $(hostname -I 2>/dev/null); do echo "  http://${IP}:${PUERTO}"; done
echo "  http://$(hostname).local:${PUERTO}   (si tu equipo entiende nombres .local)"
echo
echo "Comandos utiles:"
echo "  Ver el registro del panel : sudo journalctl -u $SERVICIO_PANEL -f"
echo "  Reiniciar el panel        : sudo systemctl restart $SERVICIO_PANEL"
echo "  Desinstalar el panel      : sudo systemctl disable --now $SERVICIO_PANEL && sudo rm /etc/systemd/system/${SERVICIO_PANEL}.service /etc/sudoers.d/discord-panel && sudo systemctl daemon-reload"
