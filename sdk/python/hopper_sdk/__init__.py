"""Typed client for Hopper's four browser verbs."""

from __future__ import annotations

import json
from typing import Any, Generic, Literal, Never, NotRequired, Sequence, TypeAlias, TypedDict, TypeVar, cast, overload
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

Scalar: TypeAlias = str | int | float | bool | None
FormData: TypeAlias = dict[str, Scalar]
Adapter: TypeAlias = Literal["playwright", "extension", "hosted"]
Schema: TypeAlias = dict[str, Any]


class PageURL(TypedDict):
    url: str


class SessionRef(TypedDict):
    sessionId: str


PageSource: TypeAlias = str | PageURL | SessionRef


class ValueIntent(TypedDict):
    op: Literal["fill", "choose", "date"]
    id: int
    value: str | int | float | bool


class CheckIntent(TypedDict):
    op: Literal["check"]
    id: int
    value: bool


class UploadIntent(TypedDict):
    op: Literal["upload"]
    id: int
    key: Literal["resume", "photo"]
    value: Literal["anorha-test.pdf", "anorha-test.png"]


Intent: TypeAlias = ValueIntent | CheckIntent | UploadIntent


class ErrorInfo(TypedDict):
    code: str
    message: str
    fix: str


class RunLink(TypedDict):
    id: str
    url: str


Data = TypeVar("Data")
Proof = TypeVar("Proof")
Need = TypeVar("Need")


class Result(TypedDict, Generic[Data, Proof, Need]):
    ok: bool
    data: Data | None
    proof: list[Proof]
    needs: list[Need]
    run: RunLink | None
    timings: dict[str, float | dict[str, float]]
    error: ErrorInfo | None


class Control(TypedDict):
    id: int
    kind: str
    label: str
    visible: bool
    options: list[str]
    section: NotRequired[str]
    value: NotRequired[Scalar]
    expanded: NotRequired[bool]
    commit: NotRequired[bool]


class CompiledView(TypedDict):
    sessionId: str | None
    fingerprint: str | None
    text: str
    json: list[Control]
    diff: str
    url: NotRequired[str]
    heading: NotRequired[str]
    price: NotRequired[str]
    gate: NotRequired[str | None]
    timings: dict[str, dict[str, float]]


class SafetyProof(TypedDict):
    safetyVerified: bool


class Diff(TypedDict):
    diff: str


class ActionProof(TypedDict):
    id: int
    op: str
    value: Scalar
    verified: NotRequired[bool]
    onPage: NotRequired[Any]
    error: NotRequired[str]


class Node(TypedDict):
    backendNodeId: int
    frame: str
    tag: str


class ValueProof(TypedDict):
    path: str
    node: Node
    text: str
    attribute: NotRequired[str]
    attributeValue: NotRequired[str]


class FieldProof(TypedDict):
    step: int | str
    label: str
    key: NotRequired[str]
    asked: NotRequired[Scalar]
    onPage: NotRequired[Any]
    match: bool
    reason: NotRequired[str]
    required: NotRequired[bool]


NavigationProof = TypedDict("NavigationProof", {
    "op": Literal["navigate", "continue"],
    "from": NotRequired[str],
    "to": NotRequired[str],
    "verified": NotRequired[bool],
    "proof": NotRequired[Any],
})
RunProof: TypeAlias = FieldProof | ValueProof | SafetyProof | NavigationProof


class Stop(TypedDict):
    url: str
    step: int | str
    label: str
    verified: bool
    id: NotRequired[int]


class RunDetails(TypedDict, total=False):
    stop: Stop
    values: Any
    proposal: dict[str, Any]
    proposalRefusal: dict[str, str]


class RunData(RunDetails):
    status: Literal["passed", "partial", "needs", "error", "gated"]
    url: str


class BackgroundData(TypedDict):
    status: str
    progress: dict[str, int]


class NeedDetails(TypedDict, total=False):
    field: str
    question: str
    required: bool
    step: str | int


class Criteria(TypedDict, total=False):
    titles: list[str]
    locations: list[str]
    excludeTitles: list[str]
    requireLocation: bool


class AnswerSeed(TypedDict):
    question: str
    kind: str
    options: NotRequired[list[str]]
    value: str | bool


class HopperError(Exception):
    """A transport failure or a response outside Hopper's v2 envelope."""

    def __init__(self, status: int, code: str, message: str, fix: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.fix = fix


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Keep the bearer credential on the configured service.
        return None


def _source(source: PageSource) -> PageURL | SessionRef:
    return {"url": source} if isinstance(source, str) else source


class Hopper:
    """Call a running Hopper service with a bearer token."""

    def __init__(self, token: str, base_url: str = "http://127.0.0.1:4747", *, timeout: float = 120):
        self._url = base_url.rstrip("/")
        self._token = token
        self._timeout = timeout
        self._opener = build_opener(_NoRedirects())

    def _request(self, path: str, body: dict[str, Any] | None = None) -> tuple[int, Any]:
        headers = {"Authorization": f"Bearer {self._token}"}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, allow_nan=False).encode("utf-8")
        request = Request(self._url + path, data=data, headers=headers, method="POST" if data is not None else "DELETE")
        try:
            response = self._opener.open(request, timeout=self._timeout)
        except HTTPError as error:
            response = error
        except OSError as error:
            raise HopperError(0, "service_unreachable", "Hopper could not reach its service.",
                              "Start hopper serve and check the service URL.") from error
        with response:
            raw = response.read()
            try:
                return response.status, json.loads(raw) if raw else None
            except ValueError as error:
                raise HopperError(response.status, "invalid_response", "Hopper returned invalid JSON.") from error

    @staticmethod
    def _error(status: int, payload: Any) -> HopperError:
        error = payload.get("error") if isinstance(payload, dict) else None
        if isinstance(error, dict):
            return HopperError(status, error.get("code", "http_error"),
                               error.get("message", f"Hopper HTTP {status}"), error.get("fix"))
        return HopperError(status, "invalid_response", "Hopper did not return an API response.")

    def _call(self, verb: str, body: dict[str, Any]) -> Result[Any, Any, Any]:
        status, payload = self._request("/v2/" + verb, body)
        if isinstance(payload, dict) and isinstance(payload.get("ok"), bool):
            return cast(Result[Any, Any, Any], payload)
        raise self._error(status, payload)

    def see(self, source: PageSource, *, adapter: Adapter | None = None,
            keep_open: bool | None = None) -> Result[CompiledView, SafetyProof, Never]:
        body: dict[str, Any] = dict(_source(source))
        if adapter is not None:
            body["adapter"] = adapter
        if keep_open is not None:
            body["keepOpen"] = keep_open
        return self._call("see", body)

    def act(self, session_id: str, intents: Sequence[Intent]) -> Result[Diff, ActionProof, Never]:
        return self._call("act", {"sessionId": session_id, "intents": list(intents)})

    @overload
    def run(self, goal: str, *, url: str, data: FormData | None = None, stop_at: Literal["submit"] = "submit",
            schema: Schema | None = None, adapter: Adapter | None = None
            ) -> Result[RunData, RunProof, str | NeedDetails]: ...

    @overload
    def run(self, goal: str, *, sources: list[str], limit: int, data: FormData | None = None,
            stop_at: Literal["submit"] = "submit", criteria: Criteria | None = None,
            per_company_cap: int | None = None, profile_id: str | None = None,
            answer_bank: list[AnswerSeed] | None = None) -> Result[BackgroundData, Never, Never]: ...

    def run(self, goal: str, *, url: str | None = None, sources: list[str] | None = None,
            limit: int | None = None, data: FormData | None = None, stop_at: Literal["submit"] = "submit",
            schema: Schema | None = None, adapter: Adapter | None = None, criteria: Criteria | None = None,
            per_company_cap: int | None = None, profile_id: str | None = None,
            answer_bank: list[AnswerSeed] | None = None) -> Result[Any, Any, Any]:
        body = {"goal": goal, "stopAt": stop_at, "url": url, "sources": sources, "limit": limit, "data": data,
                "schema": schema, "adapter": adapter, "criteria": criteria, "perCompanyCap": per_company_cap,
                "profileId": profile_id, "answerBank": answer_bank}
        return self._call("run", {key: value for key, value in body.items() if value is not None})

    def extract(self, source: PageSource, schema: Schema) -> Result[Any, ValueProof, str]:
        return self._call("extract", {**_source(source), "schema": schema})

    def close(self, session_id: str) -> None:
        status, payload = self._request("/v1/sessions/" + quote(session_id, safe=""))
        if status != 204:
            raise self._error(status, payload)
