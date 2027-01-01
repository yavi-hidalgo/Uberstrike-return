# Neonstrike

Shooter arena multijugador que se juega en el navegador, con **servidor autoritativo**: el servidor decide el movimiento, los disparos y el daño, así que el código del navegador no sirve para hacer trampas.

> El juego está *inspirado* en los shooters arcade tipo arena, pero todo (nombre, mapa, arte) es propio.

## Los mapas

- **Fábrica abandonada:** naves de ladrillo, patio de contenedores con grúa y estacionamiento, al atardecer.
- **Estación orbital:** módulos de dos pisos, hangar, reactor y puente de mando, con la Tierra debajo.
- **Hipercubo:** sala cerrada enorme llena de cubos, con trampolines.
- **Tres Islas:** islas con túneles, muelle y galeones; se puede nadar.
- **El Castillo:** fortaleza de piedra con patio, salas, murallas y torres.
- **Orbital Frontier:** estación de combate de unos 300 × 190 m suspendida sobre un planeta, para dos equipos de cinco: cinco zonas, puentes, túneles, grúas y torre de control.
- **Selva Profunda:** selva tropical de unos 360 × 250 m con ríos, cascadas y ruinas tecnológicas cubiertas de musgo, para dos equipos de seis: cinco zonas, tres rutas principales, puentes, túneles y senderos.

En todos hay botiquines que da y repone el servidor.

Lo que choca (para el servidor) son cajas simples; lo que se ve son modelos detallados encima. Así el juego se ve bien sin perder velocidad ni seguridad.

### Calidad gráfica

Se elige en el menú, en **Ajustes**:

| Calidad | Qué incluye | Para qué equipos |
|---|---|---|
| **Baja** | Sin sombras ni postprocesado y con menos luces | PCs modestos y portátiles |
| **Media** | Sombras del sol, brillo (bloom), viñeta y más luces | La mayoría de PCs |
| **Alta** | Sombras suaves de alta resolución, antialiasing SMAA y luces en los botiquines | Tarjetas tipo GTX 1660 o superiores |

Las texturas son escaneos fotográficos de Poly Haven (CC0) con color, relieve y oclusión/rugosidad/metal; los objetos (barriles, autos, contenedores, barreras...) son modelos 3D reales optimizados. Los recursos están en `client/public/assets/` y los créditos en [CREDITS.md](CREDITS.md).

## Armería

Antes de entrar eliges en el menú, en **Armas**, **dos** de las **doce armas zodiacales**, cada una con su lema, su color y su propia mira:

| Tipo | Armas | Cómo se juega |
|---|---|---|
| Rifles | Aries, Cáncer, Leo, Virgo, Libra (mira de dos aumentos) y Acuario | Automáticos y equilibrados |
| Escopetas | Tauro, Capricornio y Piscis | 8 perdigones por disparo, demoledoras de cerca |
| Francotiradores | Géminis, Escorpión y Sagitario | Mucho daño, mira de casi cinco aumentos (clic derecho) |

Además llevas siempre la **hoja de energía** de tu dios (tecla `3`), que no se elige ni gasta munición.

Las de un mismo tipo pegan parecido por segundo: la que hace más daño por disparo tira más despacio. El servidor valida la elección y calcula la dispersión de cada perdigón, así que no se puede hacer trampa con el arma.

## Requisitos

- [Node.js](https://nodejs.org/) 20 o superior (LTS)
- [Git](https://git-scm.com/)
- Un navegador moderno (Chrome, Edge o Firefox)

## Cómo jugarlo en tu PC

```bash
git clone https://github.com/yavi-hidalgo/Uberstrike-return.git
cd Uberstrike-return
npm install
npm run dev
```

Esto levanta dos cosas:

| Parte | Dirección | Qué es |
|---|---|---|
| Servidor de juego | `ws://localhost:2567` | Colyseus (Node.js). Decide todo lo que pasa en la partida. |
| Cliente web | <http://localhost:5173> | La página con el juego 3D (Three.js). |

Abre <http://localhost:5173> en **dos pestañas o dos navegadores**, escribe un nombre en cada una y estarán en la misma partida.

Para jugar con alguien de tu misma red Wi-Fi, comparte la dirección "Network" que muestra la consola, por ejemplo `http://192.168.1.20:5173`.

### Controles

| Tecla | Acción |
|---|---|
| `W` `A` `S` `D` | moverse |
| `Shift` | correr (solo hacia delante; no se puede disparar corriendo) |
| Ratón | mirar |
| Clic izquierdo | disparar |
| `Espacio` | saltar |
| `R` | recargar |
| `1` / `2` | primera arma / segunda arma |
| `3` | la hoja de energía de tu dios: clic tras clic encadena gancho largo, ascendente y doble gancho |
| Rueda del ratón | cambiar de arma |
| Clic derecho | apuntar: más precisión y zoom, pero se camina más lento (los francotiradores usan mira telescópica) |
| `Tab` | ver el marcador |
| `Esc` | pausa: ajustes de sensibilidad y volumen, y salir al menú |

Los botiquines rojos (+30 o +50 de vida) están repartidos por todo el mapa y salen marcados en el radar.

**Modos de juego** (se eligen en la pantalla principal del menú):

Por ahora se juegan **Todos contra todos** y **Dominio de Zonas** (este, en Orbital Frontier y Selva Profunda: al elegir el modo se elige el mapa, y al revés). Colaborativo y Entrenamiento están en desarrollo: al pulsarlos sale un aviso
(se activan con `listo` en `shared/src/modos.ts`; el servidor ya tiene sus reglas).

| Modo | Quiénes juegan | Cómo se gana |
|---|---|---|
| **Todos contra todos** | De 1 a 16 personas, según el mapa, y los bots que elijas | El primero en llegar a 20 bajas |
| **Dominio de Zonas** | Dos equipos, rojo y azul (de cinco en Orbital Frontier, de seis en Selva Profunda): se reparten solos y los bots completan los puestos libres; entre compañeros no se hacen daño | El primer equipo que llega a 500 puntos, o el que vaya ganando a los 15 minutos. Cada zona da un punto cada 3 segundos; se toma quedándose dentro, más rápido entre varios, y con rivales dentro no avanza |
| **Colaborativo** (en desarrollo) | De 1 a 4 personas en el mismo equipo contra los bots; entre compañeros no se hacen daño | El primer equipo que llega a 30 bajas |
| **Entrenamiento** (en desarrollo) | Una persona sola; los bots se mueven pero no disparan | No termina: es para practicar y no cuenta para el perfil |

Un disparo a la cabeza hace el doble de daño.

**Bots:** en la pantalla principal del menú eliges cuántos rivales controlados por el juego quieres (de 0 a 8). Viven en el servidor y juegan con las mismas reglas que una persona; se van solos cuando no queda nadie en la sala.

## Publicarlo en un VPS (recomendado)

Un servidor propio en internet, encendido las 24 h, con el mismo enlace siempre. Las descargas salen del
centro de datos (no de tu conexión) y la partida va por un servidor dedicado.

1. **Contrata un VPS** de 1 vCPU y **1 GB de RAM** (unos 5–6 USD/mes) con **Ubuntu 24.04**, en la región
   más cercana a quienes vayan a jugar. Al crearlo elige entrar con contraseña o con tu clave SSH.
2. **Entra por SSH** desde PowerShell (Windows) o una terminal: `ssh root@IP-DEL-VPS`
3. **Instala el juego con un solo comando** (unos 5 minutos):

   ```bash
   curl -fsSL https://raw.githubusercontent.com/yavi-hidalgo/Uberstrike-return/main/deploy/instalar.sh | sudo bash
   ```

   Al terminar muestra el enlace para compartir, del tipo `https://203-0-113-5.sslip.io` (HTTPS gratis sin
   comprar dominio). Con dominio propio: añade `-s -- --dominio juego.midominio.com` después de `bash`
   (el dominio debe apuntar ya a la IP del VPS).
4. **Para actualizar** cuando subamos cambios a GitHub: `sudo /opt/neonstrike/deploy/actualizar.sh`

Qué instala (`deploy/instalar.sh`): Node.js 22; Caddy, que sirve la página con HTTPS automático y pasa la
conexión del juego (`/colyseus`) al servidor de partidas; el juego compilado en `/opt/neonstrike`; un
servicio que arranca el servidor de partidas solo y lo reinicia si falla (`systemctl status neonstrike`);
memoria de intercambio si el VPS tiene poca RAM; y el firewall (solo SSH, 80 y 443). Si tu proveedor tiene
un firewall propio en su panel, permite también los puertos 80 y 443 allí.

### Cuentas de jugador

Las cuentas (usuario y contraseña, sin correo) se guardan en el propio VPS, en
`/var/lib/neonstrike/datos/cuentas.json`, con las contraseñas y los códigos de recuperación cifrados
(scrypt). Cada 6 horas queda una copia en `cuentas.json.bak`. Actualizar el juego no borra las cuentas.
Para guardar una copia en tu PC: `scp root@IP-DEL-VPS:/var/lib/neonstrike/datos/cuentas.json .`

Quien olvide su contraseña la cambia con el **código de recuperación** que se muestra al crear la cuenta.
Las estadísticas, el ranking y los amigos los calcula el servidor; el navegador no puede inventarse números.

## Compartirlo para que otros lo prueben

### Por internet, gratis y sin cuentas: `npm run publicar`

Publica el juego desde tu PC con un túnel rápido de Cloudflare. Nadie tiene que crear una cuenta: ni tú ni
quien juega.

1. Solo la primera vez, instala cloudflared (el programa gratuito que abre el túnel) y abre una terminal nueva:
   `winget install --id Cloudflare.cloudflared`
2. Cierra `npm run dev` si lo tienes abierto (usa los mismos puertos) y ejecuta:
   `npm run publicar`
3. Cuando aparezca el recuadro, comparte el enlace `https://….trycloudflare.com`. Tus amigos solo lo abren en
   Chrome, Edge o Firefox en un PC (se juega con teclado y ratón).

Qué hace: compila la versión optimizada del juego (carga más rápido que la de desarrollo), arranca el servidor
de juego y la página, y abre el túnel. Ten en cuenta:

- Funciona mientras tu PC esté encendido y esa ventana abierta. `Ctrl+C` lo cierra todo.
- Cada vez que lo abres el enlace es otro.
- La primera carga descarga unos 65 MB en la Fábrica y unos 36 MB en la Estación, y sale de tu conexión: si
  entran varios a la vez, tarda más.
- Cualquiera con el enlace puede entrar: compártelo solo con quien vaya a probar.
- Para saltar la compilación (si no cambiaste nada desde la última vez): `npm run publicar -- --sin-compilar`.

### En la misma red Wi-Fi

Con `npm run dev` (o `npm run publicar`) comparte la dirección "Network" que muestra la consola, por ejemplo
`http://192.168.1.20:5173`. Si Windows pregunta por el firewall, permite el acceso en redes privadas.

## Estructura del proyecto

```
shared/src/      Código común (lo usan el servidor y el cliente)
  constants.ts   Velocidad, gravedad, daño, cadencia, límites anti-trampas
  map.ts         Tipos comunes de los mapas: cajas sólidas, relieve, puntos de aparición y botiquines
  prismas.ts     Choques con forma (círculos, octágonos, rampas) de Orbital Frontier y Selva Profunda
  maps.ts        Los siete mapas que se juegan
  modos.ts       Modos de juego: cuántos caben, a cuántas bajas se gana y bots mínimos
  physics.ts     Física de movimiento, colisiones y rayos de disparo
  protocol.ts    Formato de los mensajes cliente <-> servidor
  online.ts      Reglas del juego en línea: usuarios, códigos de sala, puntos y niveles
server/src/
  index.ts       Arranque del servidor
  app.ts         Servidor completo: partidas (WebSocket) y API de cuentas (HTTP) en el mismo puerto
  ArenaRoom.ts   La sala de juego: simulación, disparos, anti-trampas, estadísticas de la cuenta
  SalaRoom.ts    Sala privada (sala de espera con código; el anfitrión elige mapa, modo, bots y duración)
  dominio.ts     Dominio de Zonas: quién tiene cada zona y los puntos de cada equipo
  rutas.ts, tactica.ts  Por dónde caminan los bots y a qué zona va cada uno
  cuentas.ts     Cuentas, sesiones, estadísticas, ranking y amigos (archivo JSON en el servidor)
  api.ts         API HTTP: entrar, crear cuenta, perfil, partidas, ranking, amigos, invitaciones
  online.ts      Quién está conectado y dónde, invitaciones y códigos de sala (en memoria)
server/test/     Pruebas automáticas con clientes reales
client/src/
  main.ts        Lógica del cliente: conexión, predicción, HUD
  menu.ts        Menú: pantalla principal, personaje, armas, ajustes y créditos
  vista3d.ts     El dios elegido en 3D dentro del menú
  iconos.ts      Dibujos de línea del menú
  enlinea.ts     Juego en línea: cuenta, partidas, sala privada, perfil, ranking y amigos
  radar.ts       Radar (mini mapa): planta actual, botiquines y desde dónde te dispararon
  zonas.ts       Dominio de Zonas: zonas del marcador, marcas del mapa y avisos
  frontier.ts    Escenario de Orbital Frontier (modelo y luz calculada)
  selva.ts, selvaglsl.ts  Escenario de Selva Profunda (plantas por niveles de detalle, ruinas, agua, cascadas y luz)
  zonasluz.ts    Luz de las cinco zonas: su color, el haz y el aro de captura
  world.ts       Motor de la escena: luces, calidad, postprocesado
  mapbuilder.ts  Botiquines
  textures.ts    Texturas: fotos (color, relieve y rugosidad) y dibujos por código (brillos, fogonazos)
  weapon.ts      Arma en primera persona y efectos de disparo
  avatars.ts     Jugadores rivales: posición, nombre, vida, golpes y muerte
  dioses.ts      Personajes (Fuego, Aire, Agua y Tierra): movimientos y armas en las manos
  brazos.ts      Tus brazos en primera persona: los del dios que elegiste, agarrando cada arma
  filo.ts        Hojas de energía: la guarda, la energía animada y la estela de cada dios
  golpes.ts      Los tres ganchos con la hoja, vistos desde los ojos y desde fuera
  mano.ts        La mano que se cierra sobre cualquier arma: busca el gatillo, apoya la palma, dobla los dedos y cuida la muñeca
  zodiaco.ts     Armas zodiacales: color de cada signo, dónde se agarran y el agua que corre en Cáncer, Acuario, Piscis y Géminis
  miras.ts       Miras de las armas zodiacales: la cruz común y la vista al apuntar de cada una
  halos.ts       Efectos de los personajes: halos, llamas, gotas y chispas
  audio.ts       Sonido: disparos grabados en capas, la hoja de cada dios, eco según el mapa y sonido posicional
```

## Cómo funciona el anti-trampas

La regla de oro: **el navegador del jugador nunca decide nada importante.** Solo envía qué teclas pulsa y hacia dónde mira, unas 30 veces por segundo.

| Trampa | Cómo se evita |
|---|---|
| **Speed hack** (moverse más rápido) | El servidor procesa como máximo 1 input por tick, con un pequeño margen por el jitter de la red. Mandar 300 inputs por segundo no sirve de nada. |
| **Disparo rápido / munición infinita** | La cadencia, la munición y la recarga las cuenta el servidor. |
| **Vida infinita / daño falso** | El servidor calcula si el disparo impacta (rayo contra cajas de colisión) y resta la vida. El cliente nunca dice "le di". |
| **Wallhack** (ver a través de paredes) | El servidor **no envía la posición** de los enemigos que no puedes ver. El dato nunca llega al navegador. El radar solo marca (3 s) a quien te acaba de dar, y ese dato lo recibe únicamente quien recibió el daño. |
| **Teletransporte** | La posición la calcula el servidor; el cliente solo la predice. Si miente, el servidor lo corrige. |
| **Lag switch** (cortar la red para "congelarse") | Si un jugador deja de enviar inputs, el servidor lo sigue simulando: cae y se queda quieto. |
| **Mensajes basura / flood** | Se validan tipos y rangos, se limitan los mensajes por segundo, y quien insiste es expulsado. |
| **Nombres maliciosos** | Se limpian en el servidor (solo letras, números y algunos símbolos; máximo 16 caracteres). |

Para que el juego se sienta fluido a pesar de todo esto:

- **Predicción del cliente:** tu personaje se mueve al instante en tu pantalla, usando la misma física que el servidor. Cuando llega la respuesta oficial, se corrige suavemente.
- **Interpolación:** los demás jugadores se dibujan con 100 ms de retraso, para que se muevan sin saltos.
- **Compensación de latencia:** al calcular un disparo, el servidor "rebobina" a los demás jugadores a donde tú los veías, con un límite de 300 ms.

**Lo que ningún servidor puede impedir del todo es el aimbot** (apuntado automático). Se puede detectar con estadísticas y reportes; eso queda para una fase posterior.

## Pruebas

```bash
npm test
```

Las pruebas levantan un servidor real y conectan jugadores falsos para comprobar:

- la entrada a la partida;
- la limpieza de nombres;
- el anti speed hack;
- el movimiento normal;
- la expulsión por inputs basura;
- el disparo y la muerte calculados por el servidor;
- el anti wallhack;
- el límite de cadencia de disparo.

## Hoja de ruta

- [x] **Fase 1:** servidor autoritativo, movimiento, disparos, muertes, rondas y anti-trampas básico.
- [x] **Fase 2:** cuentas con usuario y contraseña en el propio servidor (invitados también pueden jugar),
  salas privadas con código, lista de partidas, estadísticas, ranking y amigos.
- [x] **Fase 3:** publicar en internet en un VPS propio.
- [ ] Más adelante:
  - más mapas;
  - en CrazyGames: entrar con su cuenta automáticamente;
  - detección de aimbot;
  - controles táctiles para móvil.

Los créditos de los recursos libres están en [CREDITS.md](CREDITS.md).

## Notas técnicas

- **Colyseus 0.16:** se usa por estabilidad. `npm audit` avisa de una versión vieja de `nanoid` dentro de Colyseus, que solo es un problema con tamaños inválidos, y Colyseus no los usa. Se resolverá al migrar a Colyseus 0.18.
- **Dirección del servidor en producción:** se configura con la variable `VITE_SERVER_URL` (ver `client/.env.example`).
