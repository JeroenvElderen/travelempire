#!/usr/bin/env python3
"""Build complete 0.1-degree Greater Athens road packages from a Greece OSM PBF.

The files are read-only game assets, not a database or player data.
Input: https://download.geofabrik.de/europe/greece-latest.osm.pbf
OSM data © OpenStreetMap contributors, ODbL 1.0.
"""
import argparse
import gzip
import json
import math
import re
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path
import tempfile
import shutil

import osmium

HIGHWAYS = set("motorway motorway_link trunk trunk_link primary primary_link secondary secondary_link tertiary tertiary_link unclassified residential living_street service road track".split())
PARENTS = ("access", "vehicle", "motor_vehicle", "motorcar")
TILES = {f"{x}_{y}" for x in range(236, 239) for y in range(379, 381)}
FORMAT = "travelempire-road-tiles-v2-levels"
SPEED_FALLBACK = dict(motorway=130, motorway_link=60, trunk=110, trunk_link=60, primary=90, primary_link=50, secondary=80, secondary_link=45, tertiary=70, tertiary_link=40, residential=50, living_street=20, unclassified=70, service=30, road=50, track=30)
ROOT = Path(__file__).resolve().parents[1]

def tag(value):
    return str(value or "").strip().lower()

def posted_speed(value):
    raw = tag(value)
    if raw == "walk":
        return 5
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(mph|km/?h|kph)?", raw)
    if not match:
        return None
    speed = float(match[1]) * (1.609344 if match[2] == "mph" else 1)
    return min(160, speed) if 5 <= speed <= 240 else None


def relation_rules(tags, members):
    """Match the live importer's unconditional single-via-node policy."""
    if not re.fullmatch(r"restriction(?::.*)?", tags.get("type", "")):
        return []
    via = [ref for kind, ref, role in members if role == "via" and kind == "n"]
    if len(via) != 1 or sum(role == "via" for _, _, role in members) != 1:
        return []
    starts = [ref for kind, ref, role in members if kind == "w" and role == "from"]
    ends = sorted({ref for kind, ref, role in members if kind == "w" and role == "to"})
    if not starts or not ends:
        return []
    excluded = {v.strip().lower() for v in re.split("[;,]", tags.get("except", ""))}
    base = next((tags[k] for k in ("restriction:motorcar", "restriction:motor_vehicle", "restriction:vehicle", "restriction") if k in tags), None)
    car = None if excluded & {"motorcar", "motor_vehicle", "vehicle"} else base
    taxi = next((tags[k] for k in ("restriction:taxi", "restriction:psv") if k in tags), None)
    if taxi is None and not excluded & {"taxi", "psv"}:
        taxi = car
    def valid(value):
        return isinstance(value, str) and re.fullmatch(r"(no|only)_[a-z_]+", value)
    modes = [(car, "all")] if valid(car) and car == taxi else [(r, m) for r, m in ((car, "car"), (taxi, "taxi")) if valid(r)]
    return [{"via": via[0], "fromWay": start, "toWays": ends, "restriction": value, "mode": mode}
            for start in starts for value, mode in modes]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pbf", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "public/data/roads")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    counts, seen = Counter(), set()
    restrictions = defaultdict(list)

    class RelationHandler(osmium.SimpleHandler):
        def relation(self, relation):
            tags = {t.k: t.v for t in relation.tags}
            if not tags.get('type', '').startswith('restriction'):
                return
            for rule in relation_rules(tags, [(m.type, m.ref, m.role) for m in relation.members]):
                restrictions[rule['fromWay']].append(rule)

    RelationHandler().apply_file(str(args.pbf))
    print(f'Parsed {sum(map(len, restrictions.values()))} unconditional motor vehicle turn rules')

    with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
        tmp = Path(tmp)
        outputs = {key: stack.enter_context(gzip.open(tmp / f"athens-{key}-speed-turns.v2.jsonl.gz", "wt", encoding="utf-8", compresslevel=6)) for key in TILES}

        class Handler(osmium.SimpleHandler):
            def way(self, way):
                t = {v.k: v.v for v in way.tags}
                highway = t.get("highway")
                if highway not in HIGHWAYS or t.get("area") == "yes":
                    return
                restricted = any(tag(t.get(k)) in {"no", "private"} for k in PARENTS)
                conditional = any(k + ":conditional" in t for k in ("taxi", "psv", *PARENTS))
                taxi_only = restricted and not conditional and tag(t.get("taxi", t.get("psv"))) in {"yes", "designated", "permissive"}
                if restricted and not taxi_only:
                    return
                direction = tag(t.get("oneway:taxi", t.get("oneway:psv", t.get("oneway"))) if taxi_only else t.get("oneway"))
                oneway = -1 if direction in {"-1", "reverse"} else 1 if direction in {"yes", "true", "1"} else 0 if direction in {"no", "false", "0"} else int(t.get("junction") == "roundabout" or highway == "motorway")
                speed = posted_speed(t.get("maxspeed")) or SPEED_FALLBACK.get(highway, 50)
                extras = {"taxiOnly": True} if taxi_only else {}
                for tag_name, field in (("maxspeed:forward", "speedForward"), ("maxspeed:backward", "speedBackward")):
                    value = posted_speed(t.get(tag_name))
                    if value is not None:
                        extras[field] = value
                for name in ("layer", "level"):
                    if name in t:
                        try:
                            value = float(t[name])
                            if math.isfinite(value):
                                extras[name] = value
                        except ValueError:
                            pass
                for name in ("bridge", "tunnel"):
                    if name in t and tag(t[name]) not in {"no", "false", "0", ""}:
                        extras[name] = True
                nodes = list(way.nodes)
                for a, b in zip(nodes, nodes[1:]):
                    if a.ref == b.ref:
                        continue
                    try:
                        ax, ay, bx, by = a.lon, a.lat, b.lon, b.lat
                    except osmium.InvalidLocationError:
                        continue
                    # Match the original midpoint tile convention; preserve
                    # shared OSM node IDs without artificial intersection nodes.
                    key = f"{math.floor((ax+bx)/2/.1)}_{math.floor((ay+by)/2/.1)}"
                    if key not in TILES:
                        continue
                    length = round(6371000 * math.hypot(math.radians(bx-ax)*math.cos(math.radians((ay+by)/2)), math.radians(by-ay)), 2)
                    rid = f"{way.id}:{a.ref}:{b.ref}"
                    if length <= 0 or rid in seen:
                        continue
                    seen.add(rid)
                    road = {"id": rid, "a": a.ref, "b": b.ref, "coordinates": [[ax,ay],[bx,by]], "length": length, "highway": highway, "speed": round(speed), "oneway": oneway, **extras}
                    rules = [r for r in restrictions.get(way.id, ()) if r["via"] in (a.ref, b.ref)]
                    if rules:
                        road["turnRestrictions"] = rules
                    outputs[key].write(json.dumps(road,separators=(",",":"))+"\n")
                    counts[key] += 1

        Handler().apply_file(str(args.pbf), locations=True, idx="flex_mem")
        stack.close()
        # Refuse to publish a clipped or bogus city extract. These two core
        # Athens tiles include dense streets on both sides of longitude 23.7.
        if counts["236_379"] < 10000 or counts["237_379"] < 10000 or sum(counts.values()) < 40000:
            raise SystemExit(f"Incomplete Athens extract: {dict(counts)}")
        manifest_path = args.output / "local-tiles-manifest.json"
        manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"format": FORMAT,"tileSize": .1,"tiles": {}}
        if manifest["format"] != FORMAT or manifest["tileSize"] != .1:
            raise SystemExit("Unrecognized road manifest")
        dest = args.output / "tiles"
        dest.mkdir(exist_ok=True)
        for key in sorted(TILES):
            if not counts[key]:
                continue
            filename = f"athens-{key}-speed-turns.v2.jsonl.gz"
            if (tmp / filename).stat().st_size >= 25*1024*1024:
                raise SystemExit(f"Package exceeds static asset size: {filename}")
            with gzip.open(tmp / filename, "rt", encoding="utf-8") as data:
                if sum(1 for line in data if line.strip()) != counts[key]:
                    raise SystemExit(f"Road package validation failed: {filename}")
            shutil.move(str(tmp / filename), str(dest / filename))
            (dest / f"athens-{key}.v2.jsonl.gz").unlink(missing_ok=True)
            (dest / f"athens-{key}-turns.v2.jsonl.gz").unlink(missing_ok=True)
            manifest["tiles"][key] = {"file": filename, "edges": counts[key]}
        manifest_path.write_text(json.dumps(manifest, indent=2)+"\n")
        print(f"Generated and verified {sum(counts.values())} real segments: {dict(counts)}")

if __name__ == "__main__":
    main()
