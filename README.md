# Buceo científico · Puerto Cisnes (Aysén)

Experiencia inmersiva en Three.js: censo visual en el Canal Puyuhuapi con vista desde la máscara o en tercera persona.

## Ejecutar

Es un sitio estático (Three.js incluido en `vendor/`, sin compilar). Cualquier servidor sirve:

```bash
python3 -m http.server 5180
```

Abrir http://localhost:5180 en un navegador de escritorio.

## Modelos 3D (Blender)

El buzo (con esqueleto y animaciones `swim`/`idle`), los peces, las algas, los invertebrados, el roquerío con sus moluscos (loco, lapa, cholga, choro zapato), las naves del puerto y la centolla (con esqueleto y animaciones `idle`/`walk`/`threat`) se generan con scripts de Python en `blender/` y se exportan a `models/*.glb`:

```bash
./blender/build_all.sh
```

Las vistas previas de cada modelo quedan en `blender/previews/`. Si un GLB falta, la página usa los modelos procedurales de respaldo.

## Entrada al agua

Al empezar se abre la carta para elegir el punto de inmersión: cinco puntos sugeridos (bosque de huiro, roquerío, muelle de la Armada, muelle principal del puerto y veril) o cualquier punto del agua con un clic. Cerca de un muelle se entra con **paso de gigante** desde la cubierta; en el resto aparece la lancha de buceo con su bandera y se entra con **volteo de espalda** desde la borda. La escena empieza en tercera persona sobre la superficie (cielo de Aysén, cerros y las casas del pueblo levantadas desde las plantas de OSM), sigue al buzo a través del chapuzón y termina en primera persona bajo el agua. `Espacio` salta la escena. Las poses `sit` y `stride` del buzo salen de `blender/build_diver.py`; la lógica está en `js/entry.js`.

## Luz y texturas

- **Texturas fotográficas** (Poly Haven, CC0) en `textures/`: arena con grava (`gravelly_sand`), roca (`rock_face_03`), hormigón (`concrete_floor_worn_001`), acero oxidado (`rusty_metal_02`) y pasto con roca (`aerial_grass_rock`), cada una con color, relieve (normales) y rugosidad a 1k. Los modelos no tienen UV útiles, así que se proyectan en tres planos desde la posición (`js/textures.js`): en el mundo para lo fijo y en el objeto para los cascos, que se mueven. La textura aporta grano y relieve; la paleta la siguen dando los colores de cada material.
- **Cielo HDRI** *Overcast Soil (Pure Sky)* (Poly Haven, CC0): se gira para que su zona brillante quede hacia el sol de la escena y tiñe la neblina del horizonte. Ilumina lo que está sobre el agua y bajo el agua se ve refractado dentro de la ventana de Snell.
- **Postproceso** (`js/post.js`): oclusión ambiental calculada desde la profundidad (sombras de contacto), rayos de sol volumétricos bajo el agua (a media resolución), resplandor y reflejo plano real de la superficie cuando la cámara está sobre el agua.
- `G` alterna calidad alta y baja (queda guardada en el navegador). La resolución interna se ajusta sola para sostener unos 38 cuadros por segundo o más. En una Intel Iris Plus a 1024×768, un cuadro bajo el agua toma ~23 ms en alta y ~17 ms en baja; sobre el agua, con reflejo, ~29 ms.

## Teléfonos y tabletas

En pantallas táctiles el juego se maneja como un juego móvil, con el teléfono en horizontal. Al pulsar «Elegir punto de inmersión» se pide pantalla completa y orientación horizontal: Android/Chrome gira solo y en iPhone aparece un aviso para girar el teléfono. Si la pantalla no gira (bloqueo de rotación, o navegador interno de WhatsApp/Instagram), el aviso lo explica y ofrece «Jugar en vertical», con controles reacomodados y un campo de visión más abierto.

- **Joystick izquierdo** (aparece donde apoyas el dedo): nadar. Llevado al fondo del recorrido da la patada fuerte.
- **Joystick derecho** con el otro pulgar: mueve la mirada; cuanto más se empuja, más rápido gira.
- **Botones**: ▲ subir y ▼ bajar sobre el joystick derecho; 👁 Observar sobre el izquierdo, que se ilumina cuando hay un organismo cerca. Abajo al centro están cámara, linterna, visor, bitácora, mapa, sonido y gráficos.
- La ficha y la bitácora se cierran tocándolas. El mapa se maneja con un toque para marcar destino, arrastre para moverlo y pellizco para el zoom, y se cierra con ✕.
- El radar y el computador de muñeca se achican a las esquinas superiores. En el teléfono se parte en calidad gráfica baja; el botón ✨ la sube.

El código está en `js/touch.js`; los estilos, al final de `css/style.css` (clase `body.touch`).

## Costa real (OpenStreetMap)

La línea de costa, el río, las calles, las construcciones y el muelle de Puerto Cisnes vienen de OpenStreetMap (© colaboradores de OpenStreetMap, licencia ODbL). `tools/build_coast.py` convierte el extracto `tools/osm/cisnes-osm.json` en `data/cisnes.json`, con coordenadas locales y un campo de distancia a la costa que moldea el fondo 3D y el mapa (tecla M):

```bash
python3 tools/build_coast.py
```

El encabezado del script trae el comando para volver a descargar el extracto.

### Puerto

La zona de buceo va desde el roquerío hasta el puerto. Ahí están el muelle principal sobre pilotes, la rampa donde varan las barcazas (Muelle Local, punto de llegada de las rutas a Melinka y Quellón), una nave mayor atracada, lanchas en boyas con su muerto de concreto y una lancha en tránsito que se oye al pasar. Los trazados vienen de OpenStreetMap. Las naves son genéricas, sin marcas, y salen de `blender/build_port.py`.

## Estructura

- `js/main.js`: render, controles, cámara, respiración, HUD, interacción
- `js/world.js`: batimetría, superficie, haloclina, rayos, nieve marina, rocas, algas, invertebrados
- `js/creatures.js`: peces instanciados con shader de nado, delfines, lobo marino, centollas
- `js/diver.js`: buzo y equipo (todo procedural)
- `js/audio.js`: regulador, burbujas y ambiente sintetizados con Web Audio
- `js/species.js`: fichas y diálogos de las 17 especies
- `js/specimen.js`: vista en primer plano del organismo en la ficha
- `js/nav.js`: carta náutica generada del fondo, radar estilo GTA (marcadores, objetivos, profundímetro) y mapa completo con destino
- `js/entry.js`: elección del punto de inmersión y escena de entrada (volteo de espalda o paso de gigante)
- `js/touch.js`: controles táctiles (joystick, mirada, botones) y pantalla completa horizontal en teléfonos
- `js/textures.js`: carga de texturas y cielo HDRI, muestreo triplanar y detalle para materiales estándar
- `js/post.js`: oclusión ambiental, rayos de sol y reflejo de la superficie
