# Créditos

Todo el diseño del juego (mapas, dioses, armas zodiacales, efectos e interfaz) es original, salvo lo que se nombra aquí. Los modelos y texturas de Poly Haven se descargaron de polyhaven.com y se optimizaron (geometría reducida y texturas comprimidas).

Recursos de terceros, todos con licencias libres. Textos de las licencias:
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es),
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/deed.es),
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/deed.es),
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.es) y
[SIL OFL 1.1](https://openfontlicense.org).

| Recurso | Autor | Licencia |
|---|---|---|
| Tipografía Saira Condensed (paquete `@fontsource/saira-condensed`) | Omnibus-Type | SIL Open Font License 1.1 |
| Motor 3D Three.js | mrdoob y colaboradores | MIT |
| Postprocesado (`postprocessing`) | Raoul van Rüschen | Zlib |
| Oclusión ambiental en pantalla ([N8AO](https://github.com/N8python/n8ao)) | N8python | ISC |
| Servidor multijugador Colyseus | Endel Dreyer y colaboradores | MIT |

## Armas zodiacales

Aries, Tauro, Géminis, Cáncer, Leo, Virgo, Libra, Escorpión, Sagitario, Capricornio, Acuario y Piscis
(`client/public/assets/weapons/<signo>.glb`) y sus miras (`client/public/assets/ui/miras`) son diseño propio de Neonstrike: se modelaron y
texturizaron para este juego. Las fotos de las miras llevan la luz y la textura de estos materiales de Poly Haven (CC0): Metal Plate 02,
Kloofendal 48d Partly Cloudy Puresky, Cape Recife Beach, Hangar Interior y Studio Small 08.

## Personajes

Los dioses de Fuego, Aire, Agua y Tierra (`client/public/assets/dioses`), sus brazos en primera persona y sus hojas de energía
(`client/public/assets/filos`) son diseño propio de Neonstrike: sus modelos, texturas, efectos y movimientos se hicieron para este juego. Herramientas que se usaron para crearlos:

- [TripoSG](https://github.com/VAST-AI-Research/TripoSG), de VAST AI (licencia MIT): volúmenes de partida.
- [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B), de Black Forest Labs (licencia Apache 2.0): bocetos y los paisajes de fondo del menú (`client/public/assets/ui/menu`).

## Mapa Fábrica abandonada

### Sketchfab (CC Attribution 4.0)

| Modelo | Autor | Enlace |
|---|---|---|
| Abandoned factory | Pasha | [sketchfab](https://sketchfab.com/3d-models/none-c08537c06acd46bba24ad8251bcdf941) |
| Classic Shipping Container (Free/Gameready) | Sebastian Webster | [sketchfab](https://sketchfab.com/3d-models/none-772f4be391a245f699c54e6cf157c58d) |
| Abandoned Generic Sedan 1 - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/abandoned-generic-sedan-1-game-ready-6a2169dafc254f399387a679305bb1bf) |
| Abandoned Generic Sedan 2 - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/abandoned-generic-sedan-2-game-ready-db2df46c49f9441286c84c66208ef7ac) |
| Crashed Abandoned Car - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/crashed-abandoned-car-game-ready-66ef51a84c9843dda53bf0b4b9020011) |
| Rusty Abandoned Truck with Interior - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/rusty-abandoned-truck-with-interior-game-ready-68f715c39c07464db59e099bb8dc2d4e) |
| Crashed Abandoned Truck - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/crashed-abandoned-truck-game-ready-1e9afcb999814bcfa2ea27b22df14059) |
| Lowpoly Abandoned Simple Car Prop - Game Ready | Rashad Ibrahimli | [sketchfab](https://sketchfab.com/3d-models/lowpoly-abandoned-simple-car-prop-game-ready-946f633dca3b4008926d7049e538008a) |

Se modificaron: la fábrica se escaló a metros reales, sus texturas se comprimieron y sus colisiones se generaron a
partir de su geometría; los contenedores se tiñeron en varios tonos; y los autos se giraron, se llevaron a su tamaño
real en metros (4 a 5,35 m de largo) y sus texturas se redujeron a 1024 px.

### Poly Haven (CC0)

Modelos: modular_factory_facade (fachadas de ladrillo armadas pieza por pieza), concrete_road_barrier, concrete_road_barrier_02,
rollershutter_door, security_light, metal_trash_can, old_tyre, wooden_crate_02, wooden_military_crate,
industrial_pastic_container, exterior_aircon_unit, Barrel_01.

Texturas: asphalt_02, concrete_floor_worn_001, corrugated_iron, concrete_wall_007, rusty_metal_02, metal_plate_02,
wood_planks_dirt y metal_plate (esta, en los botiquines de este mapa y de los demás).

Cielo HDRI: industrial_sunset_02_puresky.

## Mapa Tres Islas

El diseño del mapa (relieve, galeones, faro, torre, templo, muelle, arrecife y agua) es original y está hecho con código
en este repositorio. El relieve del agua (`water_n.jpg`) también se generó con código.

### Palmeras (Sketchfab, CC Attribution 4.0)

| Modelo | Autor | Enlace |
|---|---|---|
| Coconut Palm Trees FREE Low Poly | LordSamueliSolo | [sketchfab](https://sketchfab.com/3d-models/coconut-palm-trees-free-low-poly-0e84a55ab79a44ecaa693675408aa252) |
| Coconut Palm | evolveduk | [sketchfab](https://sketchfab.com/3d-models/coconut-palm-26e787f2ff2e4c0fb004c3b0210805a3) |

Se modificaron: se separaron las palmeras sueltas, se llevaron a su altura en metros, se redujeron sus texturas y se
tiñen en varios tonos de verde.

### Poly Haven (CC0)

Texturas: coast_sand_01, aerial_beach_01, leafy_grass, forrest_ground_01, rocky_trail, aerial_rocks_02,
castle_wall_slates, white_plaster_02, clay_roof_tiles_02, old_planks_02, weathered_brown_planks.

Modelos: fern_02, boulder_01 (solo su forma, con la geometría reducida).

Cielo HDRI: kloofendal_48d_partly_cloudy_puresky.

## Mapa El Castillo

El diseño del castillo (murallas, torres, salón, alas, patio, capilla, cocinas y bodega), el valle, las montañas, los
muebles sencillos, los vitrales y los tapices son originales y están hechos con código en este repositorio.

### Poly Haven (CC0)

Texturas: medieval_blocks_03, medieval_blocks_02, medieval_wall_01, monastery_stone_floor, cobblestone_large_01,
old_wood_floor, medieval_wood, floral_jacquard, castle_wall_slates, old_planks_02, clay_roof_tiles_02, leafy_grass,
aerial_rocks_02.

Modelos: lantern_chandelier_01, large_castle_door, gothic_statue, kite_shield, stone_fire_pit, wine_barrel_01,
GothicCabinet_01, wooden_candlestick, wooden_lantern_01, cannon_01, wooden_crate_01, wooden_crate_02, antique_estoc,
ornate_war_hammer, wooden_axe (en resolución 1k).

Cielo HDRI: kloofendal_48d_partly_cloudy_puresky.

## Mapa Estación orbital

El diseño de la estación (núcleo con cúpula, pasillos, puente de mando, hangar, lanzadera, campo de fuerza, reactor,
invernadero, camarotes, comedor, almacén, esclusa, túneles y casco exterior), las consolas, los carteles y los
contenedores son originales y están hechos con código en este repositorio.

### Poly Haven (CC0)

Texturas: metal_plate, metal_plate_02, anti_skid_tiles, long_white_tiles, leather_white, dirt_floor,
hangar_concrete_floor, corrugated_iron.

Modelos: steel_frame_shelves_02, metal_tool_chest, industrial_storage_cart, korean_fire_extinguisher_01, medical_box,
plastic_crate_01, power_box_01, propane_tank, fern_02, portable_welding_cart, metal_stool_02, tool_cart (en resolución 1k).

### NASA (dominio público)

La Tierra (día, luces de noche y nubes) y el fondo de estrellas, tomados del paquete three-globe.

## Mapa Orbital Frontier

El diseño de la estación (las cinco zonas, puentes, túneles, grúas, torre de control, edificios, torres lejanas y nebulosa) es original:
su modelo, su luz y sus texturas de panel se hicieron para este juego.

### Poly Haven (CC0)

Fotos con las que se hicieron los paneles: blue_metal_plate, metal_plate_02, rusty_metal_02, brushed_concrete_03,
concrete_floor_worn_001, hangar_concrete_floor.

Modelos: tree_small_02 (los árboles), moon_rock_02 y moon_rock_03 (los asteroides).

### NASA (dominio público)

El planeta usa las fotos de la Tierra del mapa Estación orbital.

## Mapa Selva Profunda

El diseño de la selva (el terreno, los ríos y cascadas, las cinco zonas, las ruinas, los puentes, túneles y torres) es original:
su relieve, su luz, su agua, las plataneras, las orejas de elefante, las palmeras, las lianas y los grandes árboles se hicieron para este juego.

### Poly Haven (CC0)

Modelos de los que salen hojas, ramas, rocas y raíces: anthurium_botany_01, boulder_01, calathea_orbifolia_01, dead_tree_trunk,
dead_tree_trunk_02, fern_02, grass_medium_02, island_tree_01, island_tree_02, moss_01, mountainside, nettle_plant, pachira_aquatica_01,
periwinkle_plant, pine_roots, rock_07, rock_09, rock_face_01, rock_face_02, rock_moss_set_01, rock_moss_set_02, root_cluster_01,
root_cluster_02, shrub_01, shrub_02, shrub_03, shrub_04, shrub_sorrel_01, single_root, stone_01, tree_stump_02, weed_plant_02.

Fotos de suelos, cortezas, piedra y hormigón: aerial_rocks_02, bark_willow_02, brown_mud_leaves_01, cliff_side, concrete_moss,
forest_ground_04, forest_leaves_03, japanese_camphor_bark, lichen_rock, moss_wood, mossy_cobblestone, mossy_rock, palm_bark,
river_small_rocks, rock_face_03, wet_mossy_concrete_wall.

## Sonidos de armas (OpenGameArt)

Las grabaciones están recortadas, igualadas de volumen y con una ligera saturación para dar pegada
(`client/public/assets/sfx`). En el juego se mezclan con un golpe grave sintetizado y eco generado
según el mapa.

| Archivos | Origen | Autor | Licencia |
|---|---|---|---|
| `click_switch`, `click_empty` | [2 metal weapon clicks](https://opengameart.org/content/2-metal-weapon-clicks) | Michel Baradari | CC BY 3.0 |
| `e_rifle_a`, `e_rifle_b` | [Futuristic Weapons / Assault Rifle](https://opengameart.org/content/futuristic-weapons-assault-rifle) | Michael Klier | CC BY-SA 3.0 |
| `e_shotgun` | [Futuristic Shotgun](https://opengameart.org/content/futuristic-shotgun) | Michael Klier | CC BY-SA 3.0 |
| `e_sniper` | [Futuristic Sniper Rifle](https://opengameart.org/content/futuristic-sniper-rifle) | Michael Klier | CC BY-SA 3.0 |
| `reload_rifle`, `reload_shotgun` | [Gun reload sounds](https://opengameart.org/content/gun-reload-sounds) | SpringySpringo | CC0 |

Los archivos `e_*` derivan de obras CC BY-SA 3.0 y se distribuyen bajo esa misma licencia.

### Sonidos de la hoja de cada dios

`hoja_fuego` (volcán), `hoja_aire` (tornado), `hoja_agua` (tempestad) y `hoja_tierra` (terremoto) son
mezclas propias: capas sintetizadas (golpe grave, viento, lava, espuma, temblor) con estas grabaciones,
todas CC0.

| Archivo | Origen | Autor | Licencia |
|---|---|---|---|
| `hoja_fuego`, `hoja_aire` | [25 CC0 bang / firework SFX](https://opengameart.org/content/25-cc0-bang-firework-sfx) | rubberduck | CC0 |
| `hoja_fuego`, `hoja_tierra` | [75 CC0 breaking / falling / hit sfx](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) | rubberduck | CC0 |
| `hoja_fuego`, `hoja_tierra` | [Breaking Rock](https://opengameart.org/content/breaking-rock) | themightyglider | CC0 |
| `hoja_fuego` | [Battle at sea](https://opengameart.org/content/battle-at-sea) | Thimras | CC0 |
| `hoja_agua` | [100 CC0 SFX #2](https://opengameart.org/content/100-cc0-sfx-2) | rubberduck | CC0 |
| `hoja_agua` | [40 CC0 water / splash / slime SFX](https://opengameart.org/content/40-cc0-water-splash-slime-sfx) | rubberduck | CC0 |
| `hoja_tierra` | [Earthquake and Open sesame](https://opengameart.org/content/earthquake-and-open-sesame) | mieki256 | CC0 |

## Música (OpenGameArt)

| Archivo | Obra | Autor | Licencia |
|---|---|---|---|
| `music/menu.mp3` | [Cyberpunk Moonlight Sonata](https://opengameart.org/content/cyberpunk-moonlight-sonata) | Joth | CC0 |
| `music/game_calm.mp3` | [Perpetual Tension](https://opengameart.org/content/perpetual-tension) | Zander Noriega | CC BY 3.0 |
| `music/game_combat.mp3` | [Orbital Colossus (Space Boss Battle Theme)](https://opengameart.org/content/space-boss-battle-theme) | Matthew Pablo ([matthewpablo.com](http://www.matthewpablo.com)) | CC BY 3.0 |

Se modificaron: se recortaron los silencios del principio y del final, se igualó el volumen (-16 LUFS) y se
codificaron en MP3 a 160 kbps. El juego las repite con un fundido cruzado.

## Compresión de texturas

- Las texturas de modelos y mapas están en formato KTX2 (Basis Universal). El decodificador
  `client/public/basis/` (basis_transcoder.js/.wasm) proviene de three.js y es de Binomial LLC,
  licencia Apache 2.0. La compresión se hizo con la herramienta `ktx2-encoder` (no se incluye en el juego).
