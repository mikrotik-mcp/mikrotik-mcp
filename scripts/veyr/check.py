"""Read-only Veyr check against the isolated loopback fixture."""

import asyncio
import base64
import hmac
import httpx
from live import Watch
import json
import time
import os
import urllib.request
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from flowverdict.contracts import Request, Decision
from dashboard.server import model, profiles


def get(path):
    req = urllib.request.Request(
        "http://127.0.0.1:19881/api/veyr/" + path + "?device=lab",
        headers={"Authorization": "Bearer " + os.environ["LAB_TOKEN"]},
    )
    return urllib.request.urlopen(req, timeout=4)


async def main():
    def encode(data):
        return base64.urlsafe_b64encode(data).rstrip(b"=")

    body = (
        encode(b'{"alg":"HS256"}')
        + b"."
        + encode(
            json.dumps(
                {"sub": "lab", "roles": ["admin"], "exp": int(time.time()) + 180}
            ).encode()
        )
    )
    token = (
        body
        + b"."
        + encode(hmac.digest(os.environ["LAB_SECRET"].encode(), body, "sha256"))
    ).decode()
    headers = {"Authorization": "Bearer " + token}
    async with streamablehttp_client("http://127.0.0.1:19880/mcp", headers=headers) as (
        read,
        write,
        _,
    ):
        async with ClientSession(read, write) as session:
            await session.initialize()
            assert "veyr_next_observation" in {
                t.name for t in (await session.list_tools()).tools
            }
            first = None
            for profile in profiles:
                t = time.perf_counter()
                response = await session.call_tool(
                    "veyr_next_observation",
                    {"device": "lab", "consumer_id": "diagnostic_" + profile},
                )
                elapsed = (time.perf_counter() - t) * 1000
                assert not response.isError, response.content[0].text
                assert response.structuredContent == json.loads(
                    response.content[0].text
                )
                req = Request.model_validate(response.structuredContent)
                obs = req.observation
                assert (
                    req.context.device == "lab"
                    and abs(time.time() * 1000 - obs.at_ms) < 120000
                )
                first = first or obs
                assert first == obs
                evidence = json.load(get("observations/" + obs.event_id + "/evidence"))
                assert (
                    evidence["event_id"] == obs.event_id and evidence["uid"] == "test9"
                )
                engine = model(profile, "onnx")
                t = time.perf_counter()
                decision = engine.decide(obs, req.questions, req.context)
                ms = (time.perf_counter() - t) * 1000
                d = Decision.model_validate_json(decision.model_dump_json())
                assert (
                    d.event_id == obs.event_id
                    and d.feature_version == "protocol-v1"
                    and d.model_version
                )
                print(
                    profile,
                    d.model_version,
                    d.feature_version,
                    d.verdict,
                    "mcp_ms",
                    round(elapsed, 3),
                    "decision_ms",
                    round(ms, 3),
                )
            with get("stream") as stream:
                for line in stream:
                    if line.startswith(b"data:"):
                        assert (
                            Request.model_validate_json(line[5:]).observation == first
                        )
                        break
            missing = await session.call_tool(
                "veyr_next_observation", {"device": "other"}
            )
            assert (
                missing.isError
                and "NO_OBSERVATION_AVAILABLE" in missing.content[0].text
            )
            watch = Watch("lab router", 19880)
            await watch.protocol(session, ["veyr_next_observation"])
            assert watch.feed.counts["inferences"] == 5
            item = watch.feed.rows[0]
            url = (
                "http://127.0.0.1:19880/api/veyr/observations/"
                + item["event_id"]
                + "/evidence?device=lab%20router"
            )
            with urllib.request.urlopen(
                urllib.request.Request(url, headers=headers), timeout=4
            ) as evidence:
                watch.feed.attach(item, json.load(evidence))
            assert item["ip"] == "192.0.2.1"
            streamed = Watch("lab router", 19880)
            async with httpx.AsyncClient(
                base_url="http://127.0.0.1:19880/api/veyr/",
                headers=headers,
                trust_env=False,
            ) as client:
                worker = asyncio.create_task(streamed.feed.stream(client))
                try:
                    async with asyncio.timeout(6):
                        while streamed.feed.counts["received"] < 3:
                            if worker.done():
                                await worker
                            await asyncio.sleep(0.05)
                    assert streamed.feed.counts["inferences"] == 15
                finally:
                    worker.cancel()
                    await asyncio.gather(worker, return_exceptions=True)
                assert (
                    await client.get(url, headers={"Authorization": "Bearer invalid"})
                ).status_code == 401
                viewer_body = (
                    encode(b'{"alg":"HS256"}')
                    + b"."
                    + encode(b'{"sub":"test","roles":["viewer"]}')
                )
                viewer = (
                    viewer_body
                    + b"."
                    + encode(
                        hmac.digest(
                            os.environ["LAB_SECRET"].encode(), viewer_body, "sha256"
                        )
                    )
                ).decode()
                assert (
                    await client.get(url, headers={"Authorization": "Bearer " + viewer})
                ).status_code == 403
                assert (
                    await client.get(url.replace("lab%20router", "other"))
                ).status_code == 404
                async with client.stream(
                    "GET",
                    "stream",
                    params={"device": "lab"},
                    headers={"Last-Event-ID": first.event_id},
                ) as resumed:
                    async for line in resumed.aiter_lines():
                        if line.startswith("data:"):
                            assert (
                                Request.model_validate_json(line[5:]).observation.at_ms
                                > first.at_ms
                            )
                            break
                print("Evidence auth, device isolation and Last-Event-ID passed")
                samples = []
                for _ in range(100):
                    t = time.perf_counter()
                    page = await client.get(
                        "observations", params={"device": "lab", "limit": 1}
                    )
                    assert (
                        page.json()["observations"][0]["observation"]["event_id"]
                        == first.event_id
                    )
                    samples.append((time.perf_counter() - t) * 1000)
                print(
                    "HTTP ready batch(1) ms",
                    [round(sorted(samples)[i], 3) for i in [49, 94, 98]],
                )
            print("Watch.protocol exact spaced alias and five scores passed")
            print("Isolated HTTP, SSE and evidence passed")


if __name__ == "__main__":
    asyncio.run(main())
