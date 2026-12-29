# bot-dds

Bot de Discord para el gremio de Black Desert Online, con un panel web para administrarlo.

## Qué hace

- `!boss` muestra cuándo es el próximo boss semanal. `!ping` y `!test` comprueban que el bot responde.
- Avisa en un canal N minutos antes del boss semanal y manda un recordatorio un día fijo de la semana, mencionando solo al rol del gremio.
- Todo se calcula en hora de Chile (`America/Santiago`), incluido el cambio de hora de verano.

## Estructura

| Carpeta o archivo | Para qué sirve |
| --- | --- |
| `server.js` | El bot: conexión a Discord y comandos |
| `lib/` | Horarios, configuración, mensajes, programador de avisos y API interna del bot |
| `panel/` | El panel web (servidor Express y pantalla) |
| `data/` | Configuración (`config.json`) y avisos ya enviados (`estado.json`). No se sube a GitHub |
| `test/` | Pruebas automáticas (`npm test`) |
| `instalar-panel.sh` | Instala el panel como servicio en Debian o Raspberry Pi |

## Panel web

Desde el panel se puede ver el estado y el registro, reiniciar el bot, editar los avisos (día, hora, minutos de anticipación, canal y rol), editar el texto de los mensajes y enviar mensajes de prueba o personalizados.

Instalación en la máquina del bot (como usuario normal, no root):

```bash
git pull
npm install --omit=dev
bash instalar-panel.sh        # puerto 8080; para otro: bash instalar-panel.sh 8081
```

Luego se abre `http://IP-DE-LA-MAQUINA:8080`.

- El panel corre como un servicio aparte (`discord-panel`) y habla con el bot por una API que solo escucha en `127.0.0.1`.
- Para reiniciar el bot usa una única regla de `sudo` (solo `systemctl restart` del servicio del bot), que crea el instalador.
- Sin contraseña, cualquier equipo de la red local puede usarlo. Para protegerlo, agrega `PANEL_PASSWORD=tu_clave` al `.env` y reinicia el servicio del panel.
- Los cambios de configuración se aplican solos en unos segundos, sin reiniciar el bot.

## Variables de entorno

| Variable | Qué hace | Por defecto |
| --- | --- | --- |
| `TOKEN` | Token del bot de Discord (obligatoria, en `.env`) | |
| `PANEL_PASSWORD` | Contraseña del panel (opcional) | sin contraseña |
| `PANEL_PORT` | Puerto del panel | `8080` |
| `BOT_API_PORT` | Puerto de la API interna del bot | `3001` |
| `BOT_SERVICE` | Nombre del servicio systemd del bot | `discord-bot` |

## Pruebas

```bash
npm install
npm test
```
