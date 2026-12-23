"""Task-contract enforcement mirroring the TypeScript protectTools helper."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, List, Optional, Set, Tuple

from .client import AegisoraError

TOOL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
MAX_EXECUTIONS_LIMIT = 1_000_000


class TaskContractError(AegisoraError):
    """The task contract is invalid or a governed tool call was denied."""


@dataclass(frozen=True)
class TaskContract:
    """Serializable authority envelope for one agent task.

    Capability names are exact; wildcard matching is not supported.
    """

    contract_id: str
    agent_id: str
    allowed_tools: Sequence[str]
    approval_required_tools: Sequence[str] = ()
    expires_at: Optional[str] = None
    max_executions: Optional[int] = None


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    execute: Callable[[Any], Any]


class _ContractState:
    def __init__(
        self,
        contract_id: str,
        approval_required_tools: Tuple[str, ...],
        expires_at: Optional[float],
        max_executions: Optional[int],
    ) -> None:
        self.contract_id = contract_id
        self.approval_required_tools = frozenset(approval_required_tools)
        self.expires_at = expires_at
        self.max_executions = max_executions
        self._attempted_executions = 0
        self._lock = threading.Lock()

    def guard(self, name: str) -> None:
        with self._lock:
            if self.expires_at is not None and time.time() >= self.expires_at:
                raise TaskContractError(
                    f"[ENFORCEMENT:BLOCK] Task contract expired: {self.contract_id}"
                )
            if (
                self.max_executions is not None
                and self._attempted_executions >= self.max_executions
            ):
                raise TaskContractError(
                    f"[ENFORCEMENT:BLOCK] Task contract execution limit reached: {self.contract_id}"
                )
            self._attempted_executions += 1
        if name in self.approval_required_tools:
            raise TaskContractError(
                "[ENFORCEMENT:ESCALATE] Execution requires permission review."
            )


@dataclass(frozen=True)
class ProtectedTool:
    """A tool wrapper that checks the task contract before calling its handler."""

    name: str
    description: str
    _execute: Callable[[Any], Any] = field(repr=False, compare=False)
    _state: _ContractState = field(repr=False, compare=False)

    def execute(self, tool_input: Any = None) -> Any:
        self._state.guard(self.name)
        return self._execute(tool_input)


def _require_identifier(value: Any, field_name: str) -> str:
    if (
        not isinstance(value, str)
        or value.strip() != value
        or not value
        or not TOOL_NAME.match(value)
    ):
        raise TaskContractError(f"Invalid {field_name}.")
    return value


def _unique_names(values: Any, field_name: str) -> Tuple[str, ...]:
    if (
        isinstance(values, (str, bytes))
        or not isinstance(values, Sequence)
        or len(values) == 0
    ):
        raise TaskContractError(
            f"{field_name} must contain at least one exact capability name."
        )
    seen: Set[str] = set()
    result: List[str] = []
    for value in values:
        name = _require_identifier(value, field_name)
        if name in seen:
            raise TaskContractError(
                f"{field_name} contains duplicate capability: {name}"
            )
        seen.add(name)
        result.append(name)
    return tuple(result)


def _optional_unique_names(values: Any, field_name: str) -> Tuple[str, ...]:
    if values is None:
        return ()
    if isinstance(values, (str, bytes)) or not isinstance(values, Sequence):
        raise TaskContractError(f"{field_name} must be an array.")
    seen: Set[str] = set()
    result: List[str] = []
    for value in values:
        name = _require_identifier(value, field_name)
        if name in seen:
            raise TaskContractError(f"Duplicate approval capability: {name}")
        seen.add(name)
        result.append(name)
    return tuple(result)


def _parse_expires_at(value: Any) -> Optional[float]:
    if value is None:
        return None
    if not isinstance(value, str):
        raise TaskContractError("contract.expires_at must be an ISO date string.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise TaskContractError("contract.expires_at is not a valid date.") from error
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def _validate_max_executions(value: Any) -> Optional[int]:
    if value is None:
        return None
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < 1
        or value > MAX_EXECUTIONS_LIMIT
    ):
        raise TaskContractError(
            "contract.max_executions must be an integer between 1 and 1000000."
        )
    return value


def protect_tools(
    agent_id: str,
    contract: TaskContract,
    tools: Sequence[ToolDefinition],
) -> List[ProtectedTool]:
    """Validate a task contract and return guarded wrappers for its tools.

    A tool outside allowed_tools is rejected before it is wrapped. Every
    execution attempt shares one max_executions budget across the returned
    tools. Tools in approval_required_tools fail closed at ESCALATE because
    this client has no approval flow yet.
    """
    agent_id = _require_identifier(agent_id, "agent_id")

    if not isinstance(contract, TaskContract):
        raise TaskContractError("Aegisora task contract is required.")

    contract_id = _require_identifier(contract.contract_id, "contract_id")
    contract_agent_id = _require_identifier(contract.agent_id, "contract.agent_id")
    if contract_agent_id != agent_id:
        raise TaskContractError(
            "Task contract agent_id does not match the protected agent."
        )

    allowed_tools = _unique_names(contract.allowed_tools, "allowed_tools")
    allowed_set = set(allowed_tools)

    approval_required_tools = _optional_unique_names(
        contract.approval_required_tools, "approval_required_tools"
    )
    for name in approval_required_tools:
        if name not in allowed_set:
            raise TaskContractError(
                f"Approval capability is not allowed by the task contract: {name}"
            )

    expires_at = _parse_expires_at(contract.expires_at)
    max_executions = _validate_max_executions(contract.max_executions)

    if (
        isinstance(tools, (str, bytes))
        or not isinstance(tools, Sequence)
        or len(tools) == 0
    ):
        raise TaskContractError("At least one tool definition is required.")

    names: Set[str] = set()
    validated: List[Tuple[str, str, Callable[[Any], Any]]] = []
    for tool in tools:
        if not isinstance(tool, ToolDefinition):
            raise TaskContractError("Tool definition must be a ToolDefinition.")
        name = _require_identifier(tool.name, "tool.name")
        if name in names:
            raise TaskContractError(f"Duplicate tool definition: {name}")
        names.add(name)
        if name not in allowed_set:
            raise TaskContractError(f"Tool is not permitted by task contract: {name}")
        if not isinstance(tool.description, str) or not tool.description.strip():
            raise TaskContractError(f"Tool description is required: {name}")
        if not callable(tool.execute):
            raise TaskContractError(f"Tool execute function is required: {name}")
        validated.append((name, tool.description, tool.execute))

    state = _ContractState(
        contract_id=contract_id,
        approval_required_tools=approval_required_tools,
        expires_at=expires_at,
        max_executions=max_executions,
    )
    return [
        ProtectedTool(
            name=name,
            description=description,
            _execute=handler,
            _state=state,
        )
        for name, description, handler in validated
    ]
