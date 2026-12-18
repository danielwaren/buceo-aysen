#!/usr/bin/env bash
# Regenera todos los modelos GLB en models/ (requiere Blender 4.2+ en el PATH)
set -e
cd "$(dirname "$0")/.."
for s in build_fish build_algae build_diver build_inverts build_reef build_port; do
  blender -b --factory-startup --python "blender/$s.py" 2>&1 | grep -E "EXPORTED|Error|Traceback" || true
done
