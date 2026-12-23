"""
Cooperative job registry (Cycle B — concurrency & integrity).

Long-running operations must never block Live's main-thread queue drain, or
`job.status` / `job.cancel` would be unable to respond while the op runs (the
CodeRabbit §3.2.1 point). So a job is expressed as a generator of **slices**:
each ``yield`` is a cooperative yield point. In Live, the registry advances one
slice per `ctrl.schedule_message(...)` tick, returning control to the drain
loop between slices. Cancellation is honoured **between** slices.

A job record is::

    { job_id, method, status: "running"|"done"|"error"|"cancelled",
      result?, error?, cancellable }

Headless mode (tests / CLI, no scheduler): jobs run **synchronously to
completion** in a tight loop, still reporting their final state via
`job.status`.

Python 3.7 compatible: no PEP 585 builtin generics in annotations, no walrus.
"""
import threading
import uuid
from collections import OrderedDict
from typing import Callable, Dict, Optional


class Job:
    """A single tracked job. Mutated only by the registry (holding its lock
    for status transitions); `to_dict()` is a safe read snapshot."""

    def __init__(self, job_id, method, cancellable=True):
        # type: (str, str, bool) -> None
        self.job_id = job_id
        self.method = method
        self.status = "running"
        self.result = None
        self.error = None
        self.cancellable = bool(cancellable)

    def to_dict(self):
        # type: () -> dict
        record = {
            "job_id": self.job_id,
            "method": self.method,
            "status": self.status,
            "cancellable": self.cancellable,
        }
        if self.result is not None:
            record["result"] = self.result
        if self.error is not None:
            record["error"] = self.error
        return record


class JobRegistry:
    """Holds jobs and drives their cooperative slices.

    `scheduler(delay_ms, fn)` schedules `fn` on Live's main thread (typically
    `ctrl.schedule_message`). When absent (or `headless=True`), jobs run
    synchronously to completion.
    """

    def __init__(self, scheduler=None, headless=True):
        # type: (Optional[Callable], bool) -> None
        self._jobs = OrderedDict()  # type: "OrderedDict[str, Job]"
        self._lock = threading.Lock()
        self._scheduler = scheduler
        self._headless = bool(headless) or scheduler is None

    # ------------------------------------------------------------------ records

    def create(self, method, cancellable=True):
        # type: (str, bool) -> Job
        job_id = uuid.uuid4().hex[:12]
        job = Job(job_id, method, cancellable)
        with self._lock:
            self._jobs[job_id] = job
        return job

    def get(self, job_id):
        # type: (str) -> Optional[Job]
        with self._lock:
            return self._jobs.get(job_id)

    def cancel(self, job_id):
        # type: (str) -> Optional[Job]
        """Marks a running, cancellable job as cancelled. The next slice sees
        the flag and stops. Returns the record (or None if unknown)."""
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return None
            if job.status == "running" and job.cancellable:
                job.status = "cancelled"
            return job

    def _is_cancelled(self, job):
        # type: (Job) -> bool
        with self._lock:
            return job.status == "cancelled"

    # ------------------------------------------------------------------ driving

    def start(self, method, gen_factory, cancellable=True):
        # type: (str, Callable, bool) -> Job
        """Starts a job. `gen_factory` is a zero-arg callable returning a fresh
        generator whose every `yield` is one cooperative slice and whose return
        value (StopIteration.value) becomes the job result."""
        job = self.create(method, cancellable)
        gen = gen_factory()
        if self._headless:
            self._run_sync(job, gen)
        else:
            self._schedule_slice(job, gen)
        return job

    def _run_sync(self, job, gen):
        # type: (Job, object) -> None
        while True:
            if self._is_cancelled(job):
                self._close(gen)
                return
            if self._advance(job, gen):
                return

    def _schedule_slice(self, job, gen):
        # type: (Job, object) -> None
        if self._is_cancelled(job):
            self._close(gen)
            return
        if self._advance(job, gen):
            return
        self._scheduler(1, lambda: self._schedule_slice(job, gen))

    def _advance(self, job, gen):
        # type: (Job, object) -> bool
        """Runs one slice. Returns True when the job has finished (done/error)."""
        try:
            next(gen)
        except StopIteration as stop:
            value = getattr(stop, "value", None)
            self._set_done(job, value if value is not None else {"done": True})
            return True
        except Exception as exc:
            self._set_error(job, type(exc).__name__, str(exc))
            return True
        return False

    def _set_done(self, job, result):
        with self._lock:
            if job.status == "running":
                job.result = result
                job.status = "done"

    def _set_error(self, job, exc_type, reason):
        with self._lock:
            if job.status == "running":
                job.error = {"type": exc_type, "reason": reason}
                job.status = "error"

    def _close(self, gen):
        close = getattr(gen, "close", None)
        if callable(close):
            try:
                close()
            except Exception:
                pass


def demo_slices(steps):
    # type: (int) -> object
    """A tiny internal job used to prove the cooperative-slice infra offline.
    Counts `steps` slices, yielding between each, then returns a result dict."""
    count = 0
    total = max(0, int(steps))
    for _ in range(total):
        count += 1
        yield
    return {"counted": count, "steps": total}
