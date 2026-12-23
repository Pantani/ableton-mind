"""
Job-control handlers (Cycle B — concurrency & integrity).

`job.status` / `job.cancel` are **read**-class on purpose: they only inspect or
flag the in-process job registry (never Live state), so they stay responsive
even under `read_only` mode and are never blocked by the mutation permission
gate — the whole point of cooperative slicing is that control calls answer
while a long op runs.

`system._demo_job` is a tiny headless/tests-only job that proves the registry
+ cooperative-slice infra end to end (there is no blocking Live op to convert
yet). It refuses to run inside real Live.
"""
from ..errors import INVALID_STATE, OBJECT_NOT_FOUND, RpcError
from ..jobs import demo_slices
from ..schemas import DemoJobInput, JobCancelInput, JobStatusInput
from ._base import Handler, register


def _registry(handler):
    reg = getattr(handler, "_jobs", None)
    if reg is None:
        raise RpcError(INVALID_STATE, "job registry unavailable", {})
    return reg


@register("job.status")
class JobStatusHandler(Handler):
    INPUT = JobStatusInput
    PERMISSION = "read"

    def execute(self, params: JobStatusInput) -> dict:
        reg = _registry(self)
        job = reg.get(params.job_id)
        if job is None:
            raise RpcError(OBJECT_NOT_FOUND, "job not found", {"job_id": params.job_id})
        return job.to_dict()


@register("job.cancel")
class JobCancelHandler(Handler):
    INPUT = JobCancelInput
    PERMISSION = "read"

    def execute(self, params: JobCancelInput) -> dict:
        reg = _registry(self)
        job = reg.cancel(params.job_id)
        if job is None:
            raise RpcError(OBJECT_NOT_FOUND, "job not found", {"job_id": params.job_id})
        return job.to_dict()


@register("system._demo_job")
class DemoJobHandler(Handler):
    """Headless/tests-only cooperative demo job. Returns the current job record;
    in headless it has already run to completion (`status: done`)."""

    INPUT = DemoJobInput
    PERMISSION = "read"

    def execute(self, params: DemoJobInput) -> dict:
        if not bool(getattr(self, "_headless", False)):
            raise RpcError(
                INVALID_STATE,
                "system._demo_job is only available in headless/test mode",
                {},
            )
        reg = _registry(self)
        steps = int(params.steps)
        cancellable = bool(params.cancellable)
        job = reg.start(
            "system._demo_job",
            lambda: demo_slices(steps),
            cancellable=cancellable,
        )
        return job.to_dict()
