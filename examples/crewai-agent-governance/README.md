# Aegisora CrewAI Governance Example

A CrewAI agent whose tool calls are decided by the Aegisora Python data plane before the tool body runs, using the [Python client](../../sdk/python).

The model is a fixed script, so the example needs no API key and always makes the same two calls. The crew, client and data plane are real.

## Run

With [uv](https://docs.astral.sh/uv/), from the repository root:

```bash
uv run examples/crewai-agent-governance/main.py
```

Or with pip, on Python 3.10 to 3.13:

```bash
pip install ./sdk/python "crewai>=1.15,<2" fastapi uvicorn
python examples/crewai-agent-governance/main.py
```

The script starts the data plane (`core/main.py`) on a free local port and stops it at the end.

## Expected result

```text
ALLOW search -> 3 results for agents
BLOCK shell.exec -> Tool 'shell.exec' is not allowed for tenant 'tenant-demo'.
FINAL ANSWER -> The shell command was denied.
EXECUTED tools=search
EXAMPLE_RESULT=PASS
```

## What the example shows

- **ALLOW**: the `tenant-demo` policy lists `search`, so its body runs.
- **BLOCK**: `shell.exec` is not in the policy, so its body never runs and the agent is told why.
- **Caching is off**: CrewAI caches tool results by default, and a cached result is returned without a new decision. `Crew(cache=False)` sends every call through Aegisora.

## What it does not cover

The data plane decides by tenant and tool. The Python client does not have the task contracts of the TypeScript `protectTools` yet (approval-required tools, execution limit), so this example does not show them.
