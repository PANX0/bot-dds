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
| `lib/` | Horarios, configuración, mensajes, programador de avisos, bienvenida, roles por reacción, API interna del bot y actualizador |
| `panel/` | El panel web (servidor Express y pantalla) |
| `data/` | Configuración (`config.json`), avisos ya enviados (`estado.json`) e imagen de bienvenida. No se sube a GitHub |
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

## Bienvenida por privado

Cuando alguien entra al servidor, el bot le manda un mensaje privado con el nombre del servidor y un saludo (editable). Se configura en la pestaña **Bienvenida**:

- Se puede **activar y desactivar** (viene desactivada hasta que la actives).
- Variables en el texto: `{usuario}`, `{mencion}`, `{servidor}`, `{miembros}`.
- Se puede **subir una imagen** (PNG, JPG, GIF o WebP, hasta 8 MB) que se muestra al final del mensaje. El tipo se comprueba por el contenido del archivo.
- Hay vista previa y un botón para enviarte una **prueba** por privado.
- Si la persona tiene los mensajes privados cerrados, no se puede enviar: queda anotado en el panel y no afecta a nada más.
- Requiere activar **Server Members Intent** en el [Developer Portal](https://discord.com/developers/applications) (tu aplicación → Bot → Privileged Gateway Intents). Si no está activado, el bot arranca igual, sin bienvenida, y el panel lo avisa.

## Roles por reacción

En la pestaña **Roles** se arman mensajes que el bot publica en un canal: quien reacciona con un emoji recibe el rol asignado, y al quitar la reacción se le quita (opción desactivable).

- Los canales y roles se eligen de listas con los datos reales del servidor. Los roles que el bot no puede entregar (por estar por encima del suyo) aparecen marcados.
- «Guardar y publicar en Discord» crea el mensaje, le pone las reacciones y guarda su ID. Si ya existe, lo actualiza. También se puede usar un mensaje existente pegando su ID (en ese caso el bot solo agrega las reacciones).
- Emojis normales o personalizados del servidor. Hasta 10 mensajes y 20 emojis por mensaje.
- Sigue funcionando tras reiniciar el bot, incluso en mensajes antiguos.
- Permisos del bot: **Gestionar roles**, **Añadir reacciones**, **Insertar enlaces**, **Adjuntar archivos** y **Leer el historial de mensajes**. Su rol debe estar por encima de los roles que entrega.

## Actualizaciones desde el panel

La pestaña **Actualizaciones** sigue los cambios del repositorio en GitHub y actualiza el panel y el bot juntos:

- Busca cambios cada 30 minutos y muestra cuáles hay pendientes (versión instalada, versión en GitHub y lista de cambios).
- **Actualizar ahora**, o automático cada día a la hora elegida (por defecto 04:00, hora de Chile). Si la máquina estaba apagada a esa hora, lo hace al encenderse, dentro de las 3 horas siguientes.
- Pasos: descarga solo cambios que avanzan la rama (`git merge --ff-only`), instala dependencias si cambió `package.json`, revisa la sintaxis de los archivos nuevos, comprueba que el panel nuevo carga, reinicia el bot si cambió su código (y espera a que se conecte a Discord) y por último se reinicia a sí mismo; la pantalla se recarga sola.
- **Si algo falla, vuelve a la versión anterior** (código, dependencias y bot) y no reintenta esa misma versión hasta que haya una corrección.
- No actualiza si la máquina tiene cambios sin guardar o cambios propios que no están en GitHub, y espera si Klipper está imprimiendo (se puede forzar a mano).
- Permite cambiar la rama que sigue la máquina (por ejemplo de `panel-web` a `main`).
- Reemplaza al actualizador antiguo de la madrugada (`actualizar-bot.timer`); `instalar-panel.sh` ofrece desactivarlo.
- El panel no necesita permisos nuevos: reutiliza la regla de `sudo` que solo permite reiniciar el servicio del bot. Si cambia `instalar-panel.sh`, el panel avisa para volver a ejecutarlo.

## Variables de entorno

| Variable | Qué hace | Por defecto |
| --- | --- | --- |
| `TOKEN` | Token del bot de Discord (obligatoria, en `.env`) | |
| `PANEL_PASSWORD` | Contraseña del panel (opcional) | sin contraseña |
| `PANEL_PORT` | Puerto del panel | `8080` |
| `BOT_API_PORT` | Puerto de la API interna del bot | `3001` |
| `BOT_SERVICE` | Nombre del servicio systemd del bot | `discord-bot` |
| `REPO_DIR` | Repositorio git que actualiza el panel | la carpeta del proyecto |
| `MOONRAKER_PORT` | Puerto de Moonraker (para no actualizar mientras se imprime) | `7125` |

## Pruebas

```bash
npm install
npm test
```
