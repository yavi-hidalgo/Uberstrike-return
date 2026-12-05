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
ESPERA_APT=/etc/apt/apt.conf.d/80neonstrike-espera

paso() { printf '\n==> %s\n' "$*"; }
como_usuario() { runuser -u "$USUARIO" -- env HOME="$CASA" bash -c "$1"; }

# En un servidor recién creado, Ubuntu pasa los primeros minutos instalando actualizaciones por su cuenta y
# tiene bloqueado el gestor de paquetes: se espera a que termine en vez de fallar.
apt_ocupado() {
  pgrep -x apt-get >/dev/null || pgrep -x apt >/dev/null || pgrep -x dpkg >/dev/null ||
    pgrep -f '/usr/bin/unattended-upgrade( |$)' >/dev/null
}
esperar_apt() {
  local i
  for i in $(seq 1 180); do
    apt_ocupado || return 0
    [ "$i" -eq 1 ] && echo "    El sistema está instalando actualizaciones; esperando a que termine (puede tardar unos minutos)…"
    sleep 5
  done
}
# apt-get update no espera al bloqueo (falla al momento): se reintenta
apt_actualizar() {
  local i
  for i in $(seq 1 10); do
    esperar_apt
    apt-get update -y && return 0
    sleep 10
  done
  return 1
}

al_salir() {
  rm -f "$ESPERA_APT"
  [ "$1" -eq 0 ] && return
  echo
  echo "La instalación se detuvo por un error (el mensaje está justo arriba)."
  echo "Es seguro volver a ejecutar el mismo comando: retoma y actualiza lo que ya estaba hecho."
  echo "Si vuelve a fallar, copia las últimas 20 líneas y pide ayuda."
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --dominio) DOMINIO="${2:?falta el dominio}"; shift 2 ;;
      --sin-https) HTTPS=0; shift ;;
      *) echo "Opción desconocida: $1"; exit 1 ;;
    esac
  done

  [ "$(id -u)" -eq 0 ] || { echo "Ejecútalo como administrador: añade 'sudo' delante."; exit 1; }

  paso "1/7 Paquetes del sistema"
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
  # la instalación de paquetes sí espera al bloqueo (hasta 10 min), también la de Node.js y la de Caddy
  echo 'DPkg::Lock::Timeout "600";' > "$ESPERA_APT"
  trap 'al_salir $?' EXIT
  if command -v cloud-init >/dev/null; then timeout 300 cloud-init status --wait >/dev/null 2>&1 || true; fi
  apt_actualizar
  apt-get install -y curl git ca-certificates gnupg ufw debian-keyring debian-archive-keyring apt-transport-https

  paso "2/7 Memoria de intercambio (compilar el juego en un VPS de 1 GB necesita algo más de RAM)"
  if ! swapon --show | grep -q . && [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 3000000 ]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi

  paso "3/7 Node.js 22"
  if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
    esperar_apt
    curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
    bash /tmp/nodesource_setup.sh || { esperar_apt; bash /tmp/nodesource_setup.sh; }
    rm -f /tmp/nodesource_setup.sh
    apt-get install -y nodejs
  fi
  node -v

  paso "4/7 Caddy (página y conexión del juego, con HTTPS automático)"
  if ! command -v caddy >/dev/null; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt_actualizar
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
  local IP SITIO URL OK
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
		# el cielo .hdr no tiene tipo conocido: sin esto, su copia .gz saldría como «archivo gzip»
		@hdr path *.hdr
		header @hdr Content-Type application/octet-stream
		# copias .gz hechas al compilar (scripts/comprimir.mjs): modelos y cielo ~35 % más livianos
		file_server {
			precompressed gzip
		}
	}
}
EOF
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  systemctl enable caddy >/dev/null
  systemctl restart caddy

  # SSH siempre abierto antes de activar el firewall (en el puerto que use este servidor; normalmente el 22)
  local PUERTOS_SSH p
  PUERTOS_SSH="$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' || true)"
  for p in ${PUERTOS_SSH:-22}; do ufw allow "$p/tcp" >/dev/null; done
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
}

# Todo el script se lee antes de empezar (con «curl … | bash», un programa que leyera del teclado se
# comería el resto del script) y ningún paso puede quedarse esperando una respuesta.
main "$@" < /dev/null
