#!/usr/bin/env python3
"""Build JSON fixture for production-deploy-preflight.mjs from a live ECS TD.

Defaults preserve the venue-only contract. Pass --service / --repository for
marketing or workspace digest-only deploys.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys

SERVICE_REPOS = {
    "venue": "htc-production-venue-app",
    "marketing": "htc-production-marketing",
    "workspace": "htc-production-workspace",
    "scheduler": "htc-production-scheduler",
}


def ecr_field(repository: str, image_ids: str, query: str) -> str | None:
    try:
        out = subprocess.check_output(
            [
                "aws",
                "ecr",
                "describe-images",
                "--repository-name",
                repository,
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


def resolve_live_digest(repository: str, live_image: str) -> tuple[str | None, str | None]:
    """Return (digest, pushedAt) for a live TD image (tag or @digest form)."""
    if "@sha256:" in live_image:
        digest = live_image.rsplit("@", 1)[-1]
        pushed = ecr_field(repository, f"imageDigest={digest}", "imageDetails[0].imagePushedAt")
        return digest, pushed
    if ":" in live_image:
        tag = live_image.rsplit(":", 1)[-1]
        digest = ecr_field(repository, f"imageTag={tag}", "imageDetails[0].imageDigest")
        pushed = ecr_field(repository, f"imageTag={tag}", "imageDetails[0].imagePushedAt")
        return digest, pushed
    return None, None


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
    p.add_argument(
        "--service",
        default="venue",
        choices=sorted(SERVICE_REPOS.keys()),
        help="Production application service (default: venue)",
    )
    p.add_argument(
        "--repository",
        default="",
        help="Override ECR repository (defaults from --service)",
    )
    p.add_argument(
        "--expected-confirm",
        default="",
        help="Override confirm string checked by production-deploy-preflight.mjs "
        "(e.g. DEPLOY_SANDBOX_VENUE_ONLY). Default: Production venue/marketing/workspace map.",
    )
    args = p.parse_args()

    repository = args.repository or SERVICE_REPOS[args.service]
    td = json.load(open(args.live_td))
    container = td["containerDefinitions"][0]
    env = {e["name"]: e["value"] for e in container.get("environment", [])}
    live_image = container["image"]
    live_digest, live_pushed = resolve_live_digest(repository, live_image)
    cand_pushed = ecr_field(
        repository, f"imageDigest={args.digest}", "imageDetails[0].imagePushedAt"
    )
    rb_ok = (
        ecr_field(
            repository,
            f"imageDigest={args.rollback_digest}",
            "imageDetails[0].imageDigest",
        )
        is not None
    )

    payload = {
        "sha": args.sha,
        "digest": args.digest,
        "service": args.service,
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
        "requireFlags": True,
    }
    if args.expected_confirm:
        payload["expectedConfirm"] = args.expected_confirm
    with open(args.out, "w") as f:
        json.dump(payload, f, indent=2)
    print(
        json.dumps(
            {
                "service": args.service,
                "repository": repository,
                "live_image": live_image,
                "live_digest": live_digest,
                "rollback_ok": rb_ok,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
