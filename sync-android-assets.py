#!/usr/bin/env python3
"""
Sincroniza la carpeta web/ dentro de android/app/src/main/assets/www/ para empaquetar la APK.
Por seguridad, omite web/js/local-config.js por defecto (para no filtrar tu API Key en repos públicos),
a menos que pases --include-key para compilar una APK privada en local.
"""

import os
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "web")
DST = os.path.join(ROOT, "android", "app", "src", "main", "assets", "www")
INCLUDE_KEY = "--include-key" in sys.argv


def main():
    if os.path.exists(DST):
        shutil.rmtree(DST)
    os.makedirs(DST, exist_ok=True)

    for dirpath, _, filenames in os.walk(SRC):
        rel_dir = os.path.relpath(dirpath, SRC)
        target_dir = DST if rel_dir == "." else os.path.join(DST, rel_dir)
        os.makedirs(target_dir, exist_ok=True)

        for fname in filenames:
            if fname == "local-config.js" and not INCLUDE_KEY:
                continue
            shutil.copy2(os.path.join(dirpath, fname), os.path.join(target_dir, fname))

    print(f"✅ Assets web sincronizados en: {DST}")
    if not INCLUDE_KEY:
        print("🔒 Nota: local-config.js fue omitido por seguridad (puedes sincronizar tu clave desde el PC a la APK con 1 clic en la sala P2P).")


if __name__ == "__main__":
    main()
