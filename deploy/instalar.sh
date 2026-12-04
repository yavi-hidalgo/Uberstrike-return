#!/usr/bin/env bash
# Instala Neonstrike en un VPS nuevo (Ubuntu 22.04/24.04 o Debian 12) con un solo comando, como administrador:
#
#   curl -fsSL https://raw.githubusercontent.com/yavi-hidalgo/Uberstrike-return/main/deploy/instalar.sh | sudo bash
#
# Deja el juego en https://<ip-con-guiones>.sslip.io (HTTPS gratis sin comprar dominio). Opciones:
#   ... | sudo bash -s -- --dominio juego.midominio.com   usa tu dominio (debe apuntar ya a la IP del VPS)
#   ... | sudo bash -s -- --sin-https                     solo http://IP (sin certificado)
#
# Qué instala: Node.js 22, Caddy (servidor web con HTTPS automático), el juego compilado en /opt/neonstrike,
# un servicio que arranca el servidor de partidas solo (y lo reinicia si falla) y el firewall (22, 80, 443).
# Se puede volver a ejecutar sin problema: actualiza lo que ya esté instalado.
set -euo pipefail

REPO="${REPO:-https://github.com/yavi-hidalgo/Uberstrike-return.git}"
RAMA="${RAMA:-main}"
DIR=/opt/neonstrike
USUARIO=neonstrike
CASA=/var/lib/neonstrike
PUERTO_JUEGO=2567
DOMINIO=""
HTTPS=1

while [ $# -gt 0 ]; do
  case "$1" in
    --dominio) DOMINIO="${2:?falta el dominio}"; shift 2 ;;
    --sin-https) HTTPS=0; shift ;;
    *) echo "Opción desconocida: $1"; exit 1 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Ejecútalo como administrador: añade 'sudo' delante."; exit 1; }
paso() { printf '\n==> %s\n' "$*"; }
como_usuario() { runuser -u "$USUARIO" -- env HOME="$CASA" bash -c "$1"; }

paso "1/7 Paquetes del sistema"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg ufw debian-keyring debian-archive-keyring apt-transport-https

paso "2/7 Memoria de intercambio (compilar el juego en un VPS de 1 GB necesita algo más de RAM)"
if ! swapon --show | grep -q . && [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 3000000 ]; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

paso "3/7 Node.js 22"
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

paso "4/7 Caddy (página y conexión del juego, con HTTPS automático)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

paso "5/7 Descargando y compilando el juego (unos minutos)"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$CASA" --shell /usr/sbin/nologin "$USUARIO"
mkdir -p "$DIR"
chown "$USUARIO:$USUARIO" "$DIR"
chmod 755 "$DIR"
if [ -d "$DIR/.git" ]; then
  como_usuario "cd '$DIR' && git fetch --depth 1 origin '$RAMA' && git reset --hard 'origin/$RAMA'"
else
  como_usuario "git clone --depth 1 --branch '$RAMA' '$REPO' '$DIR'"
fi
como_usuario "cd '$DIR' && npm ci --no-audit --no-fund && npm run build"

paso "6/7 Servicio del servidor de partidas"
cat > /etc/systemd/system/neonstrike.service <<EOF
[Unit]
Description=Neonstrike - servidor de partidas
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USUARIO
WorkingDirectory=$DIR/server
Environment=NODE_ENV=production
Environment=PORT=$PUERTO_JUEGO
Environment=HOST=127.0.0.1
ExecStart=$DIR/node_modules/.bin/tsx src/index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable neonstrike >/dev/null
systemctl restart neonstrike

paso "7/7 Página web, HTTPS y firewall"
IP="$(curl -fsS4 --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')"
[ -n "$DOMINIO" ] || DOMINIO="$(echo "$IP" | tr . -).sslip.io"
if [ "$HTTPS" -eq 1 ]; then SITIO="$DOMINIO"; URL="https://$DOMINIO"; else SITIO=":80"; URL="http://$IP"; fi
cat > /etc/caddy/Caddyfile <<EOF
# Neonstrike: la página (archivos del juego) y la conexión del juego bajo /colyseus, en la misma dirección.
$SITIO {
	encode zstd gzip

	handle_path /colyseus/* {
		reverse_proxy 127.0.0.1:$PUERTO_JUEGO
	}

	handle {
		root * $DIR/client/dist
		# código con huella en el nombre: no cambia nunca, el navegador lo guarda para siempre
		@huella path_regexp -[A-Za-z0-9_-]{8}\.(js|css|woff2)$
		header @huella Cache-Control "public, max-age=31536000, immutable"
		# lo demás (modelos, texturas, sonidos): se guarda, pero se comprueba si cambió (respuesta 304 si no)
		@resto not path_regexp -[A-Za-z0-9_-]{8}\.(js|css|woff2)$
		header @resto Cache-Control "no-cache"
		file_server
	}
}
EOF
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy >/dev/null
systemctl restart caddy

ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

# Comprobación final (el certificado HTTPS puede tardar unos segundos la primera vez)
OK=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "$URL/" >/dev/null 2>&1; then OK=1; break; fi
  sleep 2
done
echo
echo "=================================================================="
if [ "$OK" -eq 1 ]; then
  echo "  NEONSTRIKE está publicado. Comparte este enlace:"
  echo
  echo "     $URL"
else
  echo "  El juego está instalado, pero $URL todavía no responde."
  if [ "$HTTPS" -eq 1 ]; then
    echo "  Si en un par de minutos sigue sin abrir, el certificado HTTPS no se pudo"
    echo "  emitir. Vuelve a ejecutar la instalación con --sin-https para usar http://$IP"
  fi
  echo "  Revisa también que el panel de tu proveedor permita los puertos 80 y 443."
fi
echo
echo "  Para actualizar con los últimos cambios:  sudo $DIR/deploy/actualizar.sh"
echo "  Estado del servidor de partidas:          systemctl status neonstrike"
echo "=================================================================="
