#!/usr/bin/env bash
# Actualiza Neonstrike en el VPS con lo último de GitHub y reinicia el servidor de partidas:
#
#   sudo /opt/neonstrike/deploy/actualizar.sh
#
# Las partidas en curso se cortan unos segundos (los jugadores vuelven a entrar desde el menú).
set -euo pipefail

DIR=/opt/neonstrike
USUARIO=neonstrike
CASA=/var/lib/neonstrike
RAMA="${RAMA:-main}"

[ "$(id -u)" -eq 0 ] || { echo "Ejecútalo como administrador: sudo $0"; exit 1; }
como_usuario() { runuser -u "$USUARIO" -- env HOME="$CASA" bash -c "$1"; }

echo "==> Descargando los últimos cambios"
como_usuario "cd '$DIR' && git fetch --depth 1 origin '$RAMA' && git reset --hard 'origin/$RAMA'"
echo "==> Compilando (unos minutos)"
como_usuario "cd '$DIR' && npm ci --no-audit --no-fund && npm run build"
# Servidores instalados antes de que existieran las copias .gz: se activan en la configuración de Caddy
CADDYFILE=/etc/caddy/Caddyfile
if [ -f "$CADDYFILE" ] && ! grep -q precompressed "$CADDYFILE"; then
  echo "==> Activando la descarga comprimida de modelos"
  cp "$CADDYFILE" "$CADDYFILE.antes"
  sed -i -e 's/^\([[:space:]]*\)file_server$/\1file_server {\n\1\tprecompressed gzip\n\1}/' \
    -e 's/^\([[:space:]]*\)\(header @resto Cache-Control "no-cache"\)$/\1\2\n\1@hdr path *.hdr\n\1header @hdr Content-Type application\/octet-stream/' "$CADDYFILE"
  if caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
    systemctl reload caddy
  else
    echo "    (no se pudo; se deja la configuración anterior)"
    mv "$CADDYFILE.antes" "$CADDYFILE"
  fi
fi
echo "==> Reiniciando el servidor de partidas"
systemctl restart neonstrike
sleep 2
systemctl --no-pager --lines=0 status neonstrike | head -3
echo "Listo: ya está la versión nueva."
