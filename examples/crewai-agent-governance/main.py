# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = [
#   "aegisora-client",
#   "crewai>=1.15,<2",
#   "fastapi>=0.115,<1",
#   "uvicorn>=0.34,<1",
# ]
#
# [tool.uv.sources]
# aegisora-client = { path = "../../sdk/python" }
# ///
"""CrewAI agent whose tool calls are decided by the Aegisora data plane.

Starts the reference data plane (core/main.py) on a free local port, then runs
a crew with a scripted model, so no API key is needed. See README.md.
"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

# CrewAI reads these on import. The example should not send usage data.
os.environ["CREWAI_DISABLE_TELEMETRY"] = "true"
os.environ["CREWAI_TRACING_ENABLED"] = "false"

from aegisora_client import AegisoraClient, AegisoraError, ToolCallDenied
from crewai import Agent, BaseLLM, Crew, Task
from crewai.tools import BaseTool, tool

REPO_ROOT = Path(__file__).resolve().parents[2]
TENANT_ID = "tenant-demo"


class ScriptedLLM(BaseLLM):
    """Stands in for a model: replays fixed steps in CrewAI's text tool format."""

    steps: list[str]
    seen: list[str] = []

    def call(self, messages: Any, *args: Any, **kwargs: Any) -> str:
        self.seen.append(str(messages))
        return self.steps[len(self.seen) - 1]

    def supports_function_calling(self) -> bool:
        return False

    def get_input_tokens_count(self, *args: Any, **kwargs: Any) -> int:
        return 0  # The default estimates a count and logs a warning on every call.


def build_tools(client: AegisoraClient, executed: list[str]) -> list[BaseTool]:
    """Create the crew's tools. `executed` records each body that really ran."""

    @client.protect("search")
    def run_search(query: str) -> str:
        executed.append("search")
        return f"3 results for {query}"

    @client.protect("shell.exec")
    def run_shell(command: str) -> str:
        executed.append("shell.exec")
        return f"ran {command}"

    @tool("search")
    def search(query: str) -> str:
        """Search the knowledge base."""
        return report("search", lambda: run_search(query))

    @tool("shell_exec")
    def shell_exec(command: str) -> str:
        """Run a shell command."""
        return report("shell.exec", lambda: run_shell(command))

    return [search, shell_exec]


def report(name: str, call: Any) -> str:
    """Run a protected call and tell the agent when it was denied."""
    try:
        result = call()
    except ToolCallDenied as denied:
        reason = denied.decision.raw.get("reason")
        print(f"{denied.decision.decision} {name} -> {reason}")
        return f"Denied by Aegisora: {reason}"
    print(f"ALLOW {name} -> {result}")
    return result


def run_crew(client: AegisoraClient) -> tuple[list[str], ScriptedLLM, str]:
    """Run one agent that tries an allowed tool and then a blocked one."""
    executed: list[str] = []
    llm = ScriptedLLM(
        model="scripted",
        steps=[
            'Thought: look it up\nAction: search\nAction Input: {"query": "agents"}',
            'Thought: try the shell\nAction: shell_exec\nAction Input: {"command": "whoami"}',
            "Thought: I now know the final answer\nFinal Answer: The shell command was denied.",
        ],
    )
    agent = Agent(
        role="Researcher",
        goal="Answer the question with the available tools.",
        backstory="Works under an Aegisora tenant policy.",
        tools=build_tools(client, executed),
        llm=llm,
    )
    task = Task(
        description="Search for agents, then run whoami.",
        expected_output="A one-line summary.",
        agent=agent,
    )
    # CrewAI caches tool results by default. A cached result would be returned
    # without asking Aegisora again, so every call must reach the tool.
    crew = Crew(agents=[agent], tasks=[task], cache=False)
    return executed, llm, str(crew.kickoff())


@contextmanager
def data_plane() -> Iterator[str]:
    """Run the reference data plane for the duration of the example."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "core.main:app"]
        + ["--port", str(port), "--log-level", "warning"],
        cwd=REPO_ROOT,
    )
    try:
        wait_until_healthy(url, server)
        yield url
    finally:
        server.terminate()
        server.wait(timeout=10)


def wait_until_healthy(url: str, server: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + 30
    with AegisoraClient(tenant_id=TENANT_ID, base_url=url) as client:
        while True:
            if server.poll() is not None:
                raise RuntimeError(f"data plane exited with code {server.returncode}")
            try:
                client.health()
                return
            except AegisoraError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.1)


def main() -> int:
    with data_plane() as url, AegisoraClient(tenant_id=TENANT_ID, base_url=url) as client:
        executed, llm, answer = run_crew(client)

    print(f"FINAL ANSWER -> {answer}")
    print(f"EXECUTED tools={','.join(executed)}")
    # The blocked body never ran, and the agent was told why.
    passed = executed == ["search"] and "Denied by Aegisora" in llm.seen[-1]
    print(f"EXAMPLE_RESULT={'PASS' if passed else 'FAIL'}")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
