#!/usr/bin/env python3
"""Erzeugt data/ev-models.json aus Open EV Data (https://github.com/KilowattApp/open-ev-data).

Aufruf:  python3 scripts/build-ev-data.py [pfad/zu/ev-data.json]
Ohne Argument wird die aktuelle Datei von GitHub geladen.
Daten: MIT-Lizenz mit Namensnennung – siehe data/OPEN-EV-DATA-LICENSE.
"""
import json
import sys
import urllib.request

SRC = "https://raw.githubusercontent.com/KilowattApp/open-ev-data/master/data/ev-data.json"


def main():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8") as f:
            raw = json.load(f)
    else:
        with urllib.request.urlopen(SRC, timeout=60) as r:
            raw = json.load(r)

    cars = []
    for v in raw["data"]:
        if v.get("vehicle_type") != "car" or not v.get("usable_battery_size"):
            continue
        ac = (v.get("ac_charger") or {}).get("max_power")
        cars.append({
            "b": v["brand"].strip(),
            "m": v["model"].strip(),
            "v": (v.get("variant") or "").strip(),
            "y": v.get("release_year"),
            "kwh": round(float(v["usable_battery_size"]), 1),
            "ac": round(float(ac), 1) if ac else None,
        })
    cars.sort(key=lambda c: (c["b"].lower(), c["m"].lower(), -(c["y"] or 0), c["v"].lower(), c["kwh"]))
    # exakte Dubletten entfernen
    seen, out = set(), []
    for c in cars:
        k = tuple(c.values())
        if k not in seen:
            seen.add(k)
            out.append(c)
    doc = {
        "source": "Open EV Data (https://github.com/KilowattApp/open-ev-data)",
        "license": "MIT mit Namensnennung",
        "updated_at": raw.get("meta", {}).get("updated_at"),
        "cars": out,
    }
    with open("data/ev-models.json", "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} Fahrzeuge geschrieben")


if __name__ == "__main__":
    main()
