"""Thin client for the Aegisora Python data plane (POST /intercept).

The decision is made by the service, never here. Every failure path
(network error, non-200, malformed body, missing "allowed") means the
tool does NOT run.
"""

from __future__ import annotations

import functools
import inspect
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Mapping, Optional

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
        body: Dict[str, Any] = {
            "tenant_id": self.tenant_id,
            "tool": tool,
            "action": action,
            "arguments": dict(arguments or {}),
        }
        if request_id is not None:
            body["request_id"] = request_id
        try:
            response = self._http.post("/intercept", json=body)
            response.raise_for_status()
            raw = response.json()
        except (httpx.HTTPError, ValueError, TypeError) as error:
            raise AegisoraError(f"intercept failed, failing closed: {error}") from error
        if not isinstance(raw, dict) or not isinstance(raw.get("decision"), str):
            raise AegisoraError("malformed decision from service, failing closed")
        allowed = raw.get("allowed") is True and raw["decision"] == "ALLOW"
        return Decision(
            decision=raw["decision"],
            allowed=allowed,
            route=raw.get("route"),
            tenant_id=raw.get("tenant_id"),
            tool=raw.get("tool"),
            request_id=raw.get("request_id"),
            raw=raw,
        )

    def protect(self, tool: str, action: str = "execute") -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """Decorator: ask the service first, run the function only on ALLOW."""

        def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
            signature = inspect.signature(fn)

            @functools.wraps(fn)
            def wrapper(*args: Any, **kwargs: Any) -> Any:
                bound = signature.bind(*args, **kwargs)
                decision = self.intercept(tool, action, dict(bound.arguments))
                if not decision.allowed:
                    raise ToolCallDenied(decision)
                return fn(*args, **kwargs)

            return wrapper

        return decorator