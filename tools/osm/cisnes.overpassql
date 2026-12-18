[out:json][timeout:90];
(
  way["natural"="coastline"](-44.80,-72.78,-44.68,-72.60);
  way["waterway"~"river|stream"](-44.77,-72.74,-44.70,-72.62);
  way["natural"="water"](-44.77,-72.74,-44.70,-72.62);
  way["highway"](-44.755,-72.725,-44.71,-72.65);
  way["building"](-44.755,-72.725,-44.71,-72.65);
  way["man_made"~"pier|breakwater|groyne|quay"](-44.755,-72.725,-44.71,-72.65);
  way["landuse"~"industrial|port|harbour"](-44.735,-72.70,-44.715,-72.67);
  way["leisure"="slipway"](-44.755,-72.725,-44.71,-72.65);
  way["route"="ferry"](-44.80,-72.78,-44.68,-72.60);
  node["amenity"="ferry_terminal"](-44.755,-72.725,-44.71,-72.65);
  node["place"](-44.80,-72.78,-44.68,-72.60);
);
out geom;
