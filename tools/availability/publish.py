#!/usr/bin/python3
"""Configure a keyring-backed availability importer or publish a snapshot."""

import argparse
import getpass
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener


def validate_config(config):
    origin = config["origin"]
    url = urlparse(origin)
    if url.username or url.password or url.query or url.fragment or url.path or not url.hostname:
        raise ValueError("Use the Lantern origin without a path or trailing slash.")
    if url.scheme != "https" and not (url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}):
        raise ValueError("Use HTTPS, except for an explicit loopback development origin.")
    token = config["token"]
    if not isinstance(token, str) or not token.startswith("lantern_availability_") or len(token) != 64:
        raise ValueError("Use a separate availability-import token.")
    return config


def keyring():
    import gi
    gi.require_version("Secret", "1")
    from gi.repository import Secret
    schema = Secret.Schema.new("org.lantern.AvailabilityImporter", Secret.SchemaFlags.NONE, {
        "application": Secret.SchemaAttributeType.STRING,
        "service": Secret.SchemaAttributeType.STRING,
    })
    return Secret, schema, {"application": "lantern", "service": "availability-import"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        return None  # Never send a credential to a redirected destination.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("configure", "publish", "check"))
    parser.add_argument("--config-fd", type=int, help="read origin/token JSON from an inherited private pipe instead of the keyring")
    args = parser.parse_args()
    try:
        if args.command == "configure":
            if not sys.stdin.isatty():
                raise ValueError("Configure directly in an interactive terminal.")
            config = validate_config({"origin": input("Lantern origin (https://…): ").strip().rstrip("/"), "token": getpass.getpass("Availability import token: ").strip()})
            Secret, schema, attributes = keyring()
            if not Secret.password_store_sync(schema, attributes, Secret.COLLECTION_DEFAULT, "Lantern availability importer", json.dumps(config), None):
                raise ValueError("The keyring did not save the importer configuration.")
            print("Saved the importer configuration to your system keyring.")
            return 0
        if args.config_fd is not None:
            if args.config_fd < 3:
                raise ValueError("Use a separate private pipe, descriptor 3 or higher.")
            with os.fdopen(args.config_fd) as pipe:
                config = validate_config(json.loads(pipe.read(8192)))
        else:
            Secret, schema, attributes = keyring()
            secret = Secret.password_lookup_sync(schema, attributes, None)
            if secret is None:
                raise ValueError("No importer configuration is saved. Run configure first.")
            config = validate_config(json.loads(secret))
        if args.command == "check":
            print("Importer configuration is available. Login and server access have not been tested.")
            return 0
        raw = sys.stdin.read(1_000_001)
        if len(raw) > 1_000_000:
            raise ValueError("Snapshot exceeds the request limit.")
        payload = json.loads(raw)
        if not isinstance(payload, dict) or payload.get("complete") is not True:
            raise ValueError("Only complete snapshots may be published.")
        request = Request(config["origin"] + "/api/v1/availability-imports", data=json.dumps(payload).encode(), method="POST", headers={
            "Authorization": "Bearer " + config["token"], "Content-Type": "application/json",
            "User-Agent": "Lantern-Availability-Importer/1.0",
        })
        with build_opener(NoRedirect).open(request, timeout=30) as response:
            if response.status not in {200, 201}:
                raise ValueError("Unexpected import response.")
            print("Snapshot imported." if response.status == 201 else "Snapshot already imported; no duplicate created.")
        return 0
    except HTTPError as error:
        print(f"Import rejected (HTTP {error.code}). Nothing was reported as imported. Verify the credential, mappings and snapshot.", file=sys.stderr)
    except (KeyError, TypeError, ValueError, OSError, URLError):
        print("Importer could not complete. Check the keyring configuration, complete snapshot and network connection. No success was recorded.", file=sys.stderr)
    except (KeyboardInterrupt, EOFError):
        print("Cancelled.", file=sys.stderr)
    except Exception:
        # Keyring exceptions may contain private attributes; do not print them.
        print("Keyring access failed. Unlock the desktop keyring and try again.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
