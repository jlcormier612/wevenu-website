#!/usr/bin/env python3
"""Build JSON fixture for production-deploy-preflight.mjs from a live venue TD."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys


def ecr_field(image_ids: str, query: str) -> str | None:
    try:
        out = subprocess.check_output(
            [
                "aws",
                "ecr",
                "describe-images",
                "--repository-name",
                "htc-production-venue-app",
                "--image-ids",
                image_ids,
                "--query",
                query,
                "--output",
                "text",
            ],
            text=True,
        ).strip()
        if not out or out == "None":
            return None
        return out
    except subprocess.CalledProcessError:
        return None


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--live-td", required=True)
    p.add_argument("--sha", required=True)
    p.add_argument("--digest", required=True)
    p.add_argument("--rollback-digest", required=True)
    p.add_argument("--allow-rollback", required=True)
    p.add_argument("--confirm", required=True)
    p.add_argument("--migrations", required=True)
    p.add_argument("--out", required=True)
    args = p.parse_args()

    td = json.load(open(args.live_td))
    container = td["containerDefinitions"][0]
    env = {e["name"]: e["value"] for e in container.get("environment", [])}
    live_image = container["image"]
    live_tag = live_image.rsplit(":", 1)[-1]
    live_digest = ecr_field(f"imageTag={live_tag}", "imageDetails[0].imageDigest")
    live_pushed = ecr_field(f"imageTag={live_tag}", "imageDetails[0].imagePushedAt")
    cand_pushed = ecr_field(f"imageDigest={args.digest}", "imageDetails[0].imagePushedAt")
    rb_ok = ecr_field(f"imageDigest={args.rollback_digest}", "imageDetails[0].imageDigest") is not None

    payload = {
        "sha": args.sha,
        "digest": args.digest,
        "service": "venue",
        "migrationsAuthorization": args.migrations,
        "rollbackDigest": args.rollback_digest,
        "rollbackDigestPresent": rb_ok,
        "allowRollback": str(args.allow_rollback).lower() == "true",
        "confirm": args.confirm,
        "liveDigest": live_digest,
        "livePushedAt": live_pushed,
        "candidatePushedAt": cand_pushed,
        "flags": env,
        "untouchedServicesChanged": False,
        # First-time Prod push of a SHA may not exist yet; regression check needs timestamps.
        "requireFlags": True,
    }
    with open(args.out, "w") as f:
        json.dump(payload, f, indent=2)
    print(json.dumps({"live_image": live_image, "live_digest": live_digest, "rollback_ok": rb_ok}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
