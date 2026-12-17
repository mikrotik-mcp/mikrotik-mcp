"""Produce an independent oracle on stdout, keeping all artifacts local."""

import json
import math
import polars as pl
from fixture import records
from flowverdict.protocol import enrich, signals, FIELDS
from flowverdict.contracts import Request
from dashboard.server import example

rows = list(records(1000000000))
frame = pl.DataFrame(
    [
        {
            **r,
            "end": math.ceil(r["ts"] * 1000 + r["duration"] * 1000),
            "orig_h_key": int(r["id.orig_h"][-1]),
            "resp_h_key": int(r["id.resp_h"][-1]),
            "resp_p": r["id.resp_p"],
            "protocol": 6 if r["proto"] == "tcp" else 17,
            "split": 0,
            "state": r["conn_state"],
            "y": 0,
        }
        for r in rows
    ]
)
expected = (
    enrich(frame.with_columns(*signals(pl.col("history")))).select(FIELDS).to_dicts()
)
for name in ["MOM Afranet", "Netherlands v3"]:
    try:
        Request.model_validate(
            {**example, "context": {**example["context"], "device": name}}
        )
    except ValueError as exc:
        assert "context.device" in str(exc)
    else:
        raise AssertionError("Revisit alias policy")
print(json.dumps(dict(rows=rows, expected=expected, order=FIELDS)))
