"""Isolated test feed. Only write under a newly created temporary home."""

import json
import os
import sys
import time
from pathlib import Path


def records(epoch):
    for i, t in enumerate(
        [0, 0, 1, 2000, 2001, 60000, 60001, 600000, 600001, 601001, 603000, 604000]
    ):
        yield dict(
            uid=f"test{i}",
            ts=(epoch + t) / 1000,
            duration=0,
            proto="udp" if i in (2, 6, 9) else "tcp",
            orig_pkts=1,
            resp_pkts=i % 2,
            orig_ip_bytes=48,
            resp_ip_bytes=52 * (i % 2),
            missed_bytes=0,
            history=["S", "ShDdT", "-", "D"][i % 4],
            conn_state="SF" if i % 2 else "S0",
            **{
                "id.orig_h": "192.0.2.2" if i == 4 else "192.0.2.1",
                "id.resp_h": f"198.51.100.{1 + i % 3}",
                "id.orig_p": 40000 + i,
                "id.resp_p": 443 if i % 3 else 53,
            },
        )


if __name__ == "__main__":
    root = Path(sys.argv[1])
    folder = root / ".mikrotik-mcp" / "veyr"
    folder.mkdir(parents=True, exist_ok=False)
    (root / "config.json").write_text(
        json.dumps(
            {
                "mcp": {
                    "auth": {"enabled": True, "hs256Secret": os.environ["LAB_SECRET"]}
                },
                "devices": {
                    "lab": {"host": "127.0.0.1", "port": 1},
                    "lab router": {"host": "127.0.0.1", "port": 1},
                    "other": {"host": "127.0.0.1", "port": 1},
                },
                "veyr": {
                    "enabled": True,
                    "watermarkMs": 500,
                    "evidenceTtlMs": 120000,
                    "sensors": [
                        {"device": "lab", "domain": "fixture"},
                        {"device": "lab router", "domain": "alias"},
                    ],
                },
            }
        )
    )
    (folder / "fixture.jsonl").write_text(
        "".join(json.dumps(r) + "\n" for r in records(int(time.time() * 1000) - 606000))
    )
    (folder / "alias.jsonl").write_bytes((folder / "fixture.jsonl").read_bytes())
