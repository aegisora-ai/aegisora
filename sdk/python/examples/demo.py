"""Live demo against a running data plane. See sdk/python/README.md."""

import sys

from aegisora_client import AegisoraClient, ToolCallDenied

ran = []


def main() -> int:
    with AegisoraClient(tenant_id="tenant-demo", base_url=sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000") as allowed_client:
        @allowed_client.protect("search")
        def search(query):
            ran.append("search")
            return f"results for {query}"

        print("search (tenant-demo)         ALLOW  ->", search("agents"))

    with AegisoraClient(tenant_id="tenant-restricted", base_url=sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000") as restricted_client:
        @restricted_client.protect("shell.exec")
        def shell_exec(cmd):
            ran.append("shell.exec")

        try:
            shell_exec("whoami")
        except ToolCallDenied as denied:
            print("shell.exec (tenant-restricted) DENIED ->", denied)

    ok = ran == ["search"]
    print("DEMO_RESULT=PASS" if ok else "DEMO_RESULT=FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())