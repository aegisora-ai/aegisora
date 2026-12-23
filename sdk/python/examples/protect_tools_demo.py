"""Python version of examples/quickstart/demo.cjs (no network required)."""

import json

from aegisora_client import (
    TaskContract,
    TaskContractError,
    ToolDefinition,
    protect_tools,
)


def line(label, value):
    print(f"{label:<36} {value}")


def attempt(label, fn):
    try:
        out = fn()
        line(label, f"ALLOW    -> {json.dumps(out, separators=(',', ':'))}")
    except TaskContractError as error:
        msg = str(error).splitlines()[0]
        line(label, f"DENIED   -> {msg}")


def main():
    calls = {"lookup": 0, "refund": 0, "drop": 0}

    def lookup(data):
        calls["lookup"] += 1
        return {"customerId": data["customerId"], "status": "active"}

    def refund(data):
        calls["refund"] += 1
        return {"refunded": data["amount"]}

    def drop(_):
        calls["drop"] += 1
        return {}

    lookup_tool, refund_tool = protect_tools(
        agent_id="support-agent",
        contract=TaskContract(
            contract_id="support-task-v1",
            agent_id="support-agent",
            allowed_tools=("crm.lookup", "payments.refund"),
            approval_required_tools=("payments.refund",),
            max_executions=3,
        ),
        tools=[
            ToolDefinition(
                name="crm.lookup",
                description="Read one customer record.",
                execute=lookup,
            ),
            ToolDefinition(
                name="payments.refund",
                description="Refund a payment.",
                execute=refund,
            ),
        ],
    )

    print("AEGISORA DEMO: runtime decisions before execution\n")
    attempt("1. crm.lookup (in contract)", lambda: lookup_tool.execute({"customerId": "customer-42"}))
    attempt("2. payments.refund (needs approval)", lambda: refund_tool.execute({"amount": 120}))
    attempt("3. crm.lookup again", lambda: lookup_tool.execute({"customerId": "customer-43"}))
    attempt("4. crm.lookup over maxExecutions", lambda: lookup_tool.execute({"customerId": "customer-44"}))

    def attempt_outside_contract():
        protect_tools(
            agent_id="support-agent",
            contract=TaskContract(
                contract_id="support-task-v2",
                agent_id="support-agent",
                allowed_tools=("crm.lookup",),
            ),
            tools=[
                ToolDefinition(
                    name="db.drop",
                    description="Drop a table.",
                    execute=drop,
                )
            ],
        )
        return {}

    attempt("5. db.drop (outside contract)", attempt_outside_contract)

    print("")
    line("crm.lookup executions", calls["lookup"])
    line("payments.refund executions", calls["refund"])
    line("db.drop executions", calls["drop"])

    if calls["refund"] != 0 or calls["drop"] != 0 or calls["lookup"] != 2:
        print("DEMO_RESULT=FAIL")
        return 1
    print("DEMO_RESULT=PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
