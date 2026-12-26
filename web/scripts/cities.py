# /// script
# requires-python = ">=3.10"
# dependencies = ["pyshp==3.2.0"]
# ///
"""从 Natural Earth 1:10m Populated Places 的原始 ZIP 重建离线地名。"""

import argparse
import json
from pathlib import Path

import shapefile


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="ne_10m_populated_places.zip")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "src" / "cities.json")
    args = parser.parse_args()
    with shapefile.Reader(str(args.archive)) as places:
        cities = sorted(
            [
                r.SCALERANK,
                round(r.LONGITUDE, 4),
                round(r.LATITUDE, 4),
                r.NAME_ZH or r.NAME,
                r.NAME_EN or r.NAME,
            ]
            for r in places.iterRecords()
            if r.SCALERANK <= 6
        )
    args.output.write_text(json.dumps(cities, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()
