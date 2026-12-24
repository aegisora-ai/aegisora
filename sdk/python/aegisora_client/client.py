"""Thin client for the Aegisora Python data plane (POST /intercept).

The decision is made by the service, never here. Every failure path
(network error, non-200, malformed body, missing "allowed") means the
tool does NOT run.
"""

from __future__ import annotations

import functools
import inspect
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Dict, Mapping, Optional, Tuple, TypeVar

import httpx


class AegisoraError(Exception):
    """The decision could not be obtained. The tool must not run."""


@dataclass(frozen=True)
class Decision:
    decision: str
    allowed: bool
    route: Optional[str]
    tenant_id: Optional[str]
    tool: Optional[str]
    request_id: Optional[str]
    raw: Mapping[str, Any] = field(default_factory=dict, repr=False)


class ToolCallDenied(AegisoraError):
    """The service answered, and the answer was not ALLOW."""

    def __init__(self, decision: Decision) -> None:
        super().__init__(f"{decision.decision}: tool '{decision.tool}' was not executed")
        self.decision = decision


def _intercept_body(
    tenant_id: str,
    tool: str,
    action: str,
    arguments: Optional[Mapping[str, Any]],
    request_id: Optional[str],
) -> Dict[str, Any]:
    body: Dict[str, Any] = {
        "tenant_id": tenant_id,
        "tool": tool,
        "action": action,
        "arguments": dict(arguments or {}),
    }
    if request_id is not None:
        body["request_id"] = request_id
    return body


def _parse_decision(raw: Any) -> Decision:
    if not isinstance(raw, dict) or not isinstance(raw.get("decision"), str):
        raise AegisoraError("malformed decision from service, failing closed")
    return Decision(
        decision=raw["decision"],
        allowed=raw.get("allowed") is True and raw["decision"] == "ALLOW",
        route=raw.get("route"),
        tenant_id=raw.get("tenant_id"),
        tool=raw.get("tool"),
        request_id=raw.get("request_id"),
        raw=raw,
    )


def _is_receiver(value: Any, wrapper: Callable[..., Any]) -> bool:
    """True when value is the instance or class that wrapper is a method of."""
    owner = value if isinstance(value, type) else type(value)
    for cls in owner.__mro__:
        for member in vars(cls).values():
            if isinstance(member, classmethod):
                member = member.__func__
            # Follow decorators applied on top of protect().
            while inspect.isfunction(member):
                if member is wrapper:
                    return True
                member = getattr(member, "__wrapped__", None)
    return False


def _tool_arguments(
    signature: inspect.Signature,
    wrapper: Callable[..., Any],
    args: Tuple[Any, ...],
    kwargs: Mapping[str, Any],
) -> Dict[str, Any]:
    """Name the call arguments, leaving out the receiver of a method."""
    bound = signature.bind(*args, **kwargs)
    bound.apply_defaults()
    arguments = dict(bound.arguments)
    if args and _is_receiver(args[0], wrapper):
        first = next(iter(signature.parameters.values()))
        if first.kind is inspect.Parameter.VAR_POSITIONAL:
            arguments[first.name] = args[1:]
        else:
            del arguments[first.name]
    return arguments


class AegisoraClient:
    def __init__(
        self,
        tenant_id: str,
        base_url: str = "http://127.0.0.1:8000",
        timeout: float = 5.0,
        headers: Optional[Mapping[str, str]] = None,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        self.tenant_id = tenant_id
        self._http = httpx.Client(
            base_url=base_url.rstrip("/"),
            timeout=timeout,
            headers=dict(headers or {}),
            transport=transport,
        )

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "AegisoraClient":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def health(self) -> Dict[str, Any]:
        try:
            response = self._http.get("/health")
            response.raise_for_status()
            return dict(response.json())
        except (httpx.HTTPError, ValueError) as error:
            raise AegisoraError(f"health check failed: {error}") from error

    def intercept(
        self,
        tool: str,
        action: str = "execute",
        arguments: Optional[Mapping[str, Any]] = None,
        request_id: Optional[str] = None,
    ) -> Decision:
        body = _intercept_body(self.tenant_id, tool, action, arguments, request_id)
        try:
            response = self._http.post("/intercept", json=body)
            response.raise_for_status()
            raw = response.json()
        except (httpx.HTTPError, ValueError, TypeError) as error:
            raise AegisoraError(f"intercept failed, failing closed: {error}") from error
        return _parse_decision(raw)

    def protect(self, tool: str, action: str = "execute") -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """Decorator: ask the service first, run the function only on ALLOW."""

        def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
            signature = inspect.signature(fn)

            @functools.wraps(fn)
            def wrapper(*args: Any, **kwargs: Any) -> Any:
                arguments = _tool_arguments(signature, wrapper, args, kwargs)
                decision = self.intercept(tool, action, arguments)
                if not decision.allowed:
                    raise ToolCallDenied(decision)
                return fn(*args, **kwargs)

            return wrapper

        return decorator


_ToolResult = TypeVar("_ToolResult")


class AsyncAegisoraClient:
    """Use the Python data plane from an async application."""

    def __init__(
        self,
        tenant_id: str,
        base_url: str = "http://127.0.0.1:8000",
        timeout: float = 5.0,
        headers: Optional[Mapping[str, str]] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.tenant_id = tenant_id
        self._http = httpx.AsyncClient(
            base_url=base_url.rstrip("/"),
            timeout=timeout,
            headers=dict(headers or {}),
            transport=transport,
        )

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncAegisoraClient":
        await self._http.__aenter__()
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self._http.__aexit__(*exc)

    async def health(self) -> Dict[str, Any]:
        try:
            response = await self._http.get("/health")
            response.raise_for_status()
            return dict(response.json())
        except (httpx.HTTPError, ValueError) as error:
            raise AegisoraError(f"health check failed: {error}") from error

    async def intercept(
        self,
        tool: str,
        action: str = "execute",
        arguments: Optional[Mapping[str, Any]] = None,
        request_id: Optional[str] = None,
    ) -> Decision:
        body = _intercept_body(self.tenant_id, tool, action, arguments, request_id)
        try:
            response = await self._http.post("/intercept", json=body)
            response.raise_for_status()
            raw = response.json()
        except (httpx.HTTPError, ValueError, TypeError) as error:
            raise AegisoraError(f"intercept failed, failing closed: {error}") from error
        return _parse_decision(raw)

    def protect(
        self, tool: str, action: str = "execute"
    ) -> Callable[[Callable[..., Awaitable[_ToolResult]]], Callable[..., Awaitable[_ToolResult]]]:
        """Ask for a decision when the decorated coroutine runs."""

        def decorator(
            fn: Callable[..., Awaitable[_ToolResult]],
        ) -> Callable[..., Awaitable[_ToolResult]]:
            signature = inspect.signature(fn)

            @functools.wraps(fn)
            async def wrapper(*args: Any, **kwargs: Any) -> _ToolResult:
                arguments = _tool_arguments(signature, wrapper, args, kwargs)
                decision = await self.intercept(tool, action, arguments)
                if not decision.allowed:
                    raise ToolCallDenied(decision)
                return await fn(*args, **kwargs)

            return wrapper

        return decorator
