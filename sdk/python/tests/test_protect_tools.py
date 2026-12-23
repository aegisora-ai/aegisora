import asyncio

import pytest

from aegisora_client import (
    TaskContract,
    TaskContractError,
    ToolDefinition,
    protect_tools,
)


def make_contract(**overrides):
    values = {
        "contract_id": "support-task-v1",
        "agent_id": "support-agent",
        "allowed_tools": ("crm.lookup",),
    }
    values.update(overrides)
    return TaskContract(**values)


def tool(name="crm.lookup", description="Read one customer record.", execute=None):
    return ToolDefinition(
        name=name,
        description=description,
        execute=execute if execute is not None else (lambda data: data),
    )


def test_allowed_tool_executes_and_preserves_output():
    calls = []

    def lookup(data):
        calls.append(data)
        return {"customerId": data["customerId"], "status": "active"}

    [lookup_tool] = protect_tools(
        "support-agent",
        make_contract(),
        [tool(execute=lookup)],
    )

    assert lookup_tool.name == "crm.lookup"
    assert lookup_tool.description == "Read one customer record."
    assert lookup_tool.execute({"customerId": "customer-42"}) == {
        "customerId": "customer-42",
        "status": "active",
    }
    assert calls == [{"customerId": "customer-42"}]


def test_tool_outside_contract_is_rejected_and_never_executes():
    calls = []

    def drop(_):
        calls.append("drop")

    with pytest.raises(TaskContractError) as info:
        protect_tools(
            "support-agent",
            make_contract(allowed_tools=("crm.lookup",)),
            [tool(name="db.drop", execute=drop)],
        )
    assert str(info.value) == "Tool is not permitted by task contract: db.drop"
    assert calls == []


def test_approval_required_tool_is_denied_and_never_executes():
    calls = []

    def refund(data):
        calls.append(data)

    lookup_tool, refund_tool = protect_tools(
        "support-agent",
        make_contract(
            allowed_tools=("crm.lookup", "payments.refund"),
            approval_required_tools=("payments.refund",),
        ),
        [
            tool(),
            tool(name="payments.refund", description="Refund a payment.", execute=refund),
        ],
    )

    with pytest.raises(TaskContractError) as info:
        refund_tool.execute({"amount": 120})
    assert str(info.value) == "[ENFORCEMENT:ESCALATE] Execution requires permission review."
    assert calls == []
    assert lookup_tool.execute({"customerId": "customer-42"}) == {"customerId": "customer-42"}


def test_execution_limit_is_shared_across_tools():
    contract = make_contract(
        allowed_tools=("crm.lookup", "payments.refund"),
        max_executions=2,
    )
    calls = []

    def lookup(data):
        calls.append("lookup")

    def refund(data):
        calls.append("refund")

    lookup_tool, refund_tool = protect_tools(
        "support-agent",
        contract,
        [
            tool(execute=lookup),
            tool(
                name="payments.refund",
                description="Refund a payment.",
                execute=refund,
            ),
        ],
    )

    lookup_tool.execute({"customerId": "customer-42"})
    refund_tool.execute({"amount": 120})
    with pytest.raises(TaskContractError) as info:
        lookup_tool.execute({"customerId": "customer-43"})

    assert str(info.value) == (
        "[ENFORCEMENT:BLOCK] Task contract execution limit reached: support-task-v1"
    )
    assert calls == ["lookup", "refund"]


def test_approval_denial_consumes_execution_budget():
    calls = []
    lookup_tool, refund_tool = protect_tools(
        "support-agent",
        make_contract(
            allowed_tools=("crm.lookup", "payments.refund"),
            approval_required_tools=("payments.refund",),
            max_executions=1,
        ),
        [
            tool(execute=lambda data: calls.append("lookup")),
            tool(
                name="payments.refund",
                description="Refund a payment.",
                execute=lambda data: calls.append("refund"),
            ),
        ],
    )

    with pytest.raises(TaskContractError, match="ENFORCEMENT:ESCALATE"):
        refund_tool.execute({"amount": 120})
    with pytest.raises(TaskContractError, match="execution limit reached"):
        lookup_tool.execute({"customerId": "customer-42"})

    assert calls == []


def test_expired_contract_fails_closed():
    calls = []

    [lookup_tool] = protect_tools(
        "support-agent",
        make_contract(expires_at="2020-01-01T00:00:00.000Z"),
        [tool(execute=lambda data: calls.append(data))],
    )

    with pytest.raises(TaskContractError, match="Task contract expired: support-task-v1"):
        lookup_tool.execute({"customerId": "customer-42"})
    assert calls == []


def test_async_tool_reserves_execution_budget_and_never_runs_when_denied():
    calls = []

    async def lookup(data):
        calls.append(data["customerId"])
        await asyncio.sleep(0)
        return {"customerId": data["customerId"]}

    async def refund(data):
        calls.append("refund")

    lookup_tool, refund_tool = protect_tools(
        "support-agent",
        make_contract(
            allowed_tools=("crm.lookup", "payments.refund"),
            approval_required_tools=("payments.refund",),
            max_executions=1,
        ),
        [
            tool(execute=lookup),
            tool(name="payments.refund", description="Refund a payment.", execute=refund),
        ],
    )

    async def run():
        pending = lookup_tool.execute({"customerId": "first"})
        with pytest.raises(TaskContractError, match="execution limit reached"):
            await lookup_tool.execute({"customerId": "second"})
        assert await pending == {"customerId": "first"}
        assert calls == ["first"]

    asyncio.run(run())

    gated_calls = []

    async def gated_refund(data):
        gated_calls.append(data)

    [gated] = protect_tools(
        "support-agent",
        make_contract(
            allowed_tools=("payments.refund",),
            approval_required_tools=("payments.refund",),
        ),
        [tool(name="payments.refund", description="Refund a payment.", execute=gated_refund)],
    )

    async def run_gated():
        with pytest.raises(TaskContractError, match="ENFORCEMENT:ESCALATE"):
            await gated.execute({"amount": 120})

    asyncio.run(run_gated())
    assert gated_calls == []


def test_registration_snapshots_allowed_tools():
    allowed = ["crm.lookup"]
    [lookup_tool] = protect_tools(
        "support-agent",
        make_contract(allowed_tools=allowed),
        [tool(execute=lambda data: "ok")],
    )

    allowed.clear()
    assert lookup_tool.execute({}) == "ok"


@pytest.mark.parametrize(
    ("contract", "message"),
    [
        (make_contract(agent_id="other-agent"), "does not match the protected agent"),
        (make_contract(contract_id="bad id"), "Invalid contract_id."),
        (make_contract(allowed_tools=[]), "at least one exact capability name"),
        (make_contract(allowed_tools=("crm.lookup", "crm.lookup")), "duplicate capability"),
        (make_contract(allowed_tools=("crm.*",)), "Invalid allowed_tools."),
        (make_contract(approval_required_tools=("db.drop",)), "not allowed by the task contract"),
        (make_contract(approval_required_tools=("crm.lookup", "crm.lookup")), "Duplicate approval capability"),
        (make_contract(max_executions=0), "max_executions"),
        (make_contract(max_executions=True), "max_executions"),
        (make_contract(expires_at="not-a-date"), "not a valid date"),
    ],
)
def test_invalid_contract_is_rejected(contract, message):
    with pytest.raises(TaskContractError) as info:
        protect_tools("support-agent", contract, [tool()])
    assert message in str(info.value)


def test_invalid_tool_definitions_are_rejected():
    with pytest.raises(TaskContractError, match="At least one tool definition"):
        protect_tools("support-agent", make_contract(), [])

    with pytest.raises(TaskContractError, match="Duplicate tool definition: crm.lookup"):
        protect_tools("support-agent", make_contract(), [tool(), tool()])

    with pytest.raises(TaskContractError, match="Tool description is required"):
        protect_tools("support-agent", make_contract(), [tool(description="  ")])

    with pytest.raises(TaskContractError, match="Tool execute function is required"):
        protect_tools("support-agent", make_contract(), [tool(execute=False)])

    with pytest.raises(TaskContractError, match="must be a ToolDefinition"):
        protect_tools("support-agent", make_contract(), [{"name": "crm.lookup"}])
