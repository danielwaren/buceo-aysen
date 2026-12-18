"""Convierte el extracto de OpenStreetMap de Puerto Cisnes (tools/osm/cisnes-osm.json) en data/cisnes.json:
- origen geográfico del mundo 3D (x = este, z = sur, en metros),
- campo de distancia con signo a la costa real (positivo = mar), fino para el fondo 3D y grueso para el mapa,
- costa, río, calles, construcciones y muelles en coordenadas locales.

Datos © colaboradores de OpenStreetMap (ODbL). Para actualizar el extracto:
  curl -A "buceo-aysen-map-builder/1.0" --data-urlencode "data@tools/osm/cisnes.overpassql" \
       https://overpass-api.de/api/interpreter -o tools/osm/cisnes-osm.json
Uso: python3 tools/build_coast.py
"""
import json, math, base64, struct, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
osm = json.load(open(os.path.join(ROOT, 'tools/osm/cisnes-osm.json')))

LAT0, LON0 = -44.728, -72.684          # referencia frente a la costanera
SHORE_X = 44.0                          # la costa queda a 44 m al este del origen del mundo (como el fondo original)
KX = 111320 * math.cos(math.radians(LAT0)); KZ = 110540

def proj(lat, lon): return ((lon - LON0) * KX, -(lat - LAT0) * KZ)

ways = [e for e in osm['elements'] if e['type'] == 'way']
coast = [[proj(p['lat'], p['lon']) for p in w['geometry']] for w in ways if w['tags'].get('natural') == 'coastline']

# origen: la costa cruza z = 0 a SHORE_X metros al este
cross = []
for line in coast:
    for (ax, az), (bx, bz) in zip(line, line[1:]):
        if (az <= 0 < bz) or (bz <= 0 < az):
            cross.append(ax + (bx - ax) * (0 - az) / (bz - az))
cx = min(cross, key=abs)
OX = cx - SHORE_X                       # desplazamiento del origen en metros locales
lat_o, lon_o = LAT0, LON0 + OX / KX
print('cruce costa', round(cx, 1), '-> origen', round(lat_o, 6), round(lon_o, 6))

def loc(p): x, z = proj(p['lat'], p['lon']); return (x - OX, z)
coast = [[(x - OX, z) for x, z in line] for line in coast]

# ---------- campo de distancia con signo ----------
segs = []
for line in coast:
    for a, b in zip(line, line[1:]):
        if a != b: segs.append((a, b))
CELL = 60.0
buckets = {}
for i, (a, b) in enumerate(segs):
    x0, x1 = sorted((a[0], b[0])); z0, z1 = sorted((a[1], b[1]))
    for gx in range(int(math.floor(x0 / CELL)), int(math.floor(x1 / CELL)) + 1):
        for gz in range(int(math.floor(z0 / CELL)), int(math.floor(z1 / CELL)) + 1):
            buckets.setdefault((gx, gz), []).append(i)

def sdf(px, pz, cap):
    gx, gz = int(math.floor(px / CELL)), int(math.floor(pz / CELL))
    best, bsin, bsign = 1e18, -1, 1
    ring = 0
    while True:
        cand = []
        for ix in range(gx - ring, gx + ring + 1):
            for iz in range(gz - ring, gz + ring + 1):
                if max(abs(ix - gx), abs(iz - gz)) == ring: cand += buckets.get((ix, iz), [])
        for i in cand:
            (ax, az), (bx, bz) = segs[i]
            dx, dz = bx - ax, bz - az; L2 = dx * dx + dz * dz
            t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / L2))
            qx, qz = ax + dx * t, az + dz * t
            d = math.hypot(px - qx, pz - qz)
            # tierra a la izquierda del sentido de la línea (convención OSM), en ejes este-norte
            cr = dx * (-(pz - az)) - (-dz) * (px - ax)
            sn = abs(cr) / (math.sqrt(L2) * max(d, 1e-9))
            if d < best - 1e-6 or (abs(d - best) <= 1e-6 and sn > bsin):
                best, bsin, bsign = d, sn, (-1 if cr > 0 else 1)
        if best <= ring * CELL or ring * CELL > cap: break
        ring += 1
    if best > 1e17: return None                  # lejos de toda costa: el lado se hereda de los vecinos
    return min(best, cap) * bsign

def grid(x0, z0, x1, z1, res, cap, fmt, scale):
    nx, nz = int(round((x1 - x0) / res)) + 1, int(round((z1 - z0) / res)) + 1
    vals = [sdf(x0 + (k % nx) * res, z0 + (k // nx) * res, cap) for k in range(nx * nz)]
    frontier = [k for k, v in enumerate(vals) if v is not None]
    while frontier:                              # propagación del signo hacia las celdas lejanas
        nxt = []
        for k in frontier:
            i, j = k % nx, k // nx
            for a, b in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                if 0 <= a < nx and 0 <= b < nz and vals[b * nx + a] is None:
                    vals[b * nx + a] = cap * (1 if vals[k] > 0 else -1); nxt.append(b * nx + a)
        frontier = nxt
    out = bytearray()
    for v in vals:
        out += struct.pack(fmt, max(-32767 if fmt == '<h' else -127, min(32767 if fmt == '<h' else 127, int(round(v * scale)))))
    return {'x0': x0, 'z0': z0, 'res': res, 'nx': nx, 'nz': nz, 'scale': scale, 'type': 'i16' if fmt == '<h' else 'i8', 'data': base64.b64encode(bytes(out)).decode()}

fine = grid(-400, -560, 160, 220, 2, 600, '<h', 10)         # decímetros: zona de buceo + puerto, para el fondo 3D
coarse = grid(-2400, -2400, 2400, 2400, 12, 500, '<b', 0.25)  # 4 m por unidad, para el mapa grande
print('grillas', fine['nx'], fine['nz'], coarse['nx'])

# ---------- vectores ----------
LIM = 2600
def keep(pts): return any(abs(x) < LIM and abs(z) < LIM for x, z in pts)
def rnd(pts): return [[round(x, 1), round(z, 1)] for x, z in pts]
out = {'origin': {'lat': lat_o, 'lon': lon_o}, 'attribution': '© colaboradores de OpenStreetMap', 'sdfFine': fine, 'sdfCoarse': coarse,
       'coast': [], 'rivers': [], 'water': [], 'roads': [], 'buildings': [], 'piers': [], 'places': [],
       'ferries': [], 'terminals': [], 'slipways': [], 'port': [], 'pois': []}
out['coast'] = [rnd(l) for l in coast if keep(l)]
MAJOR = {'primary', 'secondary', 'tertiary', 'trunk'}
MINOR = {'residential', 'unclassified', 'service', 'living_street', 'road'}
for w in ways:
    t = w['tags']; pts = [loc(p) for p in w['geometry']]
    if t.get('route') == 'ferry':           # rutas de transbordador: solo el tramo cercano
        near = [p for p in pts if abs(p[0]) < 6000 and abs(p[1]) < 6000]
        out['ferries'].append({'name': t.get('name', ''), 'p': rnd(near)}); continue
    if not keep(pts): continue
    if t.get('leisure') == 'slipway': out['slipways'].append(rnd(pts)); continue
    if t.get('landuse') in ('industrial', 'port', 'harbour'): out['port'].append(rnd(pts)); continue
    if 'building' in t and t.get('name'):
        cx = sum(p[0] for p in pts) / len(pts); cz = sum(p[1] for p in pts) / len(pts)
        out['pois'].append({'name': t['name'], 'x': round(cx, 1), 'z': round(cz, 1)})
    if 'waterway' in t: out['rivers'].append({'w': t['waterway'], 'name': t.get('name', ''), 'p': rnd(pts)})
    elif t.get('natural') == 'water': out['water'].append(rnd(pts))
    elif 'highway' in t:
        hw = t['highway']; c = 'major' if hw in MAJOR else 'minor' if hw in MINOR else 'path'
        out['roads'].append({'c': c, 'name': t.get('name', ''), 'p': rnd(pts)})
    elif 'building' in t: out['buildings'].append(rnd(pts))
    elif 'man_made' in t: out['piers'].append({'k': t['man_made'], 'area': pts[0] == pts[-1], 'p': rnd(pts)})
for e in osm['elements']:
    if e['type'] == 'node' and e.get('tags', {}).get('amenity') == 'ferry_terminal':
        x, z = loc(e); out['terminals'].append({'name': e['tags'].get('name', ''), 'x': round(x, 1), 'z': round(z, 1)})
    if e['type'] == 'node' and 'place' in e.get('tags', {}):
        x, z = loc(e)
        if abs(x) < LIM and abs(z) < LIM: out['places'].append({'name': e['tags'].get('name', ''), 'kind': e['tags']['place'], 'x': round(x, 1), 'z': round(z, 1)})
for k in ('coast', 'rivers', 'roads', 'buildings', 'piers', 'places', 'ferries', 'terminals', 'slipways', 'port', 'pois'): print(k, len(out[k]))
for p in out['piers']: print('muelle', p['k'], p['p'][0], p['p'][-1], len(p['p']))
path = os.path.join(ROOT, 'data/cisnes.json')
json.dump(out, open(path, 'w'), separators=(',', ':'), ensure_ascii=False)
print('escrito', path, os.path.getsize(path) // 1024, 'KB')
