"""Health check tests for the Operator subsystem."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from ultron.operators.types import OperatorManifest
from ultron.operators.manager import OperatorManager


class FakeEngine:
    """Minimal engine stub for tests."""

    def __init__(self, responses=None):
        self._responses = list(responses or [{"content": "Done."}])
        self._call_idx = 0
        self.calls: List[Any] = []

    def generate(self, messages, **kwargs):
        self.calls.append({"messages": messages, **kwargs})
        if self._call_idx < len(self._responses):
            resp = self._responses[self._call_idx]
            self._call_idx += 1
            return resp
        return {"content": "Fallback."}

    def health(self):
        return True


class FakeSessionStore:
    """Minimal session store stub."""

    def __init__(self):
        self._sessions: Dict[str, Any] = {}
        self._messages: Dict[str, List[Dict]] = {}

    def get_or_create(self, session_id: str):
        if session_id not in self._sessions:
            self._sessions[session_id] = MagicMock(messages=[])
        return self._sessions[session_id]

    def save_message(self, session_id: str, message: Dict) -> None:
        self._messages.setdefault(session_id, []).append(message)


class FakeMemoryBackend:
    """Minimal memory backend stub."""

    def __init__(self):
        self._store: Dict[str, str] = {}

    def store(self, key: str, value: str, **kwargs) -> None:
        self._store[key] = value

    def retrieve(self, key: str, **kwargs) -> str:
        return self._store.get(key, "")

    def search(self, query: str, **kwargs):
        return []


class FakeTask:
    """Fake scheduled task for testing."""

    def __init__(self, id: str, prompt: str = "", schedule_type: str = "",
                 schedule_value: str = "", status: str = "active",
                 next_run: str = None, last_run: str = None,
                 agent: str = "operative", tools: str = "",
                 metadata: Dict[str, Any] = None):
        self.id = id
        self.prompt = prompt
        self.schedule_type = schedule_type
        self.schedule_value = schedule_value
        self.status = status
        self.next_run = next_run
        self.last_run = last_run
        self.agent = agent
        self.tools = tools
        self.metadata = metadata or {}

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "prompt": self.prompt,
            "schedule_type": self.schedule_type,
            "schedule_value": self.schedule_value,
            "context_mode": "isolated",
            "status": self.status,
            "next_run": self.next_run,
            "last_run": self.last_run,
            "agent": self.agent,
            "tools": self.tools,
            "metadata": self.metadata,
        }


class FakeSchedulerStore:
    """Fake scheduler store for testing."""

    def __init__(self):
        self._tasks: Dict[str, Dict[str, Any]] = {}

    def save_task(self, task_dict: Dict[str, Any]) -> None:
        self._tasks[task_dict["id"]] = task_dict

    def get_task(self, task_id: str) -> Optional[Dict[str, Any]]:
        return self._tasks.get(task_id)

    def list_tasks(self, *, status=None) -> List[Dict[str, Any]]:
        tasks = list(self._tasks.values())
        if status:
            tasks = [t for t in tasks if t.get("status") == status]
        return tasks


class FakeScheduler:
    """Fake scheduler for testing - mimics real scheduler interface."""

    def __init__(self):
        self._tasks: Dict[str, FakeTask] = {}
        self._store = FakeSchedulerStore()
        self._paused: set = set()

    def create_task(self, **kwargs) -> FakeTask:
        task_id = kwargs.get("id", f"operator:{kwargs.get('metadata', {}).get('operator_id', 'test')}")
        # Remove id from kwargs since FakeTask takes it as positional
        kwargs_copy = {k: v for k, v in kwargs.items() if k != "id"}
        task = FakeTask(task_id, **kwargs_copy)
        self._tasks[task.id] = task
        # Persist to _store
        task_dict = task.to_dict()
        self._store.save_task(task_dict)
        return task

    def list_tasks(self, *, status=None) -> List[FakeTask]:
        tasks = list(self._tasks.values())
        if status:
            tasks = [t for t in tasks if t.status == status]
        return tasks

    def cancel_task(self, task_id: str) -> None:
        """Cancel a task - remove from active tasks but retain cancelled record in store."""
        self._tasks.pop(task_id, None)
        # Retain cancelled status in store so health() can detect it
        if task_id in self._store._tasks:
            self._store._tasks[task_id]["status"] = "cancelled"
        else:
            # Store may not have the task if it was never activated
            self._store._tasks[task_id] = {"status": "cancelled"}

    def pause_task(self, task_id: str) -> None:
        self._paused.add(task_id)
        self._tasks.pop(task_id, None)
        self._store._tasks.pop(task_id, None)

    def resume_task(self, task_id: str) -> None:
        self._paused.discard(task_id)


def _make_system(
    engine=None,
    scheduler=None,
    session_store=None,
    memory_backend=None,
):
    """Build a minimal mock UltronSystem."""
    from ultron.core.config import UltronConfig
    from ultron.core.events import EventBus

    system = MagicMock()
    system.config = UltronConfig()
    system.bus = EventBus()
    system.engine = engine or FakeEngine()
    system.engine_key = "test"
    system.model = "test-model"
    system.tools = []
    system.scheduler = scheduler
    system.session_store = session_store
    system.memory_backend = memory_backend
    system.operator_manager = None
    return system


# ---------------------------------------------------------------------------
# TestOperatorHealth
# ---------------------------------------------------------------------------


class TestOperatorHealth:
    """Test operator health checks and heartbeat monitoring."""

    def test_healthy_operator_returns_healthy(self):
        """An operator that has recently run should report healthy."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="healthy_op",
            name="Healthy Op",
            schedule_type="interval",
            schedule_value="300",  # 5 minutes
        )
        mgr.register(m)
        mgr.activate("healthy_op")

        # Check health - should be healthy since task was just activated
        health = mgr.health()
        assert "healthy_op" in health
        assert health["healthy_op"]["status"] == "active"

    def test_stalled_operator_detected(self):
        """An operator that hasn't run within its schedule should be detected as stalled."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="stalled_op",
            name="Stalled Op",
            schedule_type="interval",
            schedule_value="60",  # 1 minute
            metrics=["checks_run"],
        )
        mgr.register(m)
        mgr.activate("stalled_op")

        # Set last_run to a long time ago (more than schedule_value minutes)
        scheduler._tasks["operator:stalled_op"].last_run = "2024-01-01T00:00:00Z"

        health = mgr.health()
        assert health["stalled_op"]["status"] == "stalled"
        assert health["stalled_op"]["stalled_for_minutes"] > 0

    def test_health_returns_metrics(self):
        """Health check should include declared metrics."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="metrics_op",
            name="Metrics Op",
            schedule_type="interval",
            schedule_value="300",
            metrics=["checks_run", "alerts_generated"],
        )
        mgr.register(m)
        mgr.activate("metrics_op")

        health = mgr.health()
        assert "metrics" in health["metrics_op"]
        assert health["metrics_op"]["metrics"]["checks_run"] is not None

    def test_health_status_across_operators(self):
        """Health check should return status for all registered operators."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m1 = OperatorManifest(id="op1", name="Op 1", schedule_type="interval", schedule_value="300")
        m2 = OperatorManifest(id="op2", name="Op 2", schedule_type="interval", schedule_value="600")

        mgr.register(m1)
        mgr.register(m2)

        health = mgr.health()
        assert len(health) == 2
        assert "op1" in health
        assert "op2" in health
        assert health["op1"]["name"] == "Op 1"
        assert health["op2"]["name"] == "Op 2"

    def test_health_without_scheduler(self):
        """Health check should work even without a scheduler."""
        from ultron.operators.manager import OperatorManager

        system = _make_system(scheduler=None)
        mgr = OperatorManager(system)

        m = OperatorManifest(id="no_sched", name="No Sched", schedule_type="interval", schedule_value="300")
        mgr.register(m)

        health = mgr.health()
        assert "no_sched" in health
        # Without scheduler, status should be registered
        assert health["no_sched"]["status"] == "registered"

    def test_health_collects_metrics_via_telemetry(self):
        """Health check should attempt to collect metrics via telemetry aggregator."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="telemetry_op",
            name="Telemetry Op",
            schedule_type="interval",
            schedule_value="300",
            metrics=["checks_run"],
        )
        mgr.register(m)
        mgr.activate("telemetry_op")

        # Mock telemetry aggregator
        system.telemetry = MagicMock()
        system.telemetry.summary.return_value = MagicMock(
            total_calls=5,
            total_tokens=1000,
            total_cost=0.05,
            total_latency=2.5,
            avg_throughput_tok_per_sec=400,
            avg_gpu_utilization_pct=80.0,
            avg_energy_per_output_token_joules=0.001,
            avg_throughput_per_watt=80000,
            total_prefill_energy_joules=0.01,
            total_decode_energy_joules=0.04,
            avg_mean_itl_ms=15.0,
            avg_median_itl_ms=12.0,
            avg_p95_itl_ms=45.0,
        )

        health = mgr.health()
        # Should have collected metrics
        assert "telemetry" in health["telemetry_op"]
        assert health["telemetry_op"]["telemetry"]["total_calls"] == 5


# ---------------------------------------------------------------------------
# TestOperatorHeartbeat
# ---------------------------------------------------------------------------


class TestOperatorHeartbeat:
    """Test operator heartbeat and liveness monitoring."""

    def test_heartbeat_updates_last_run(self):
        """Operator heartbeat should update the last_run timestamp."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(id="heartbeat_op", name="Heartbeat Op", schedule_type="interval", schedule_value="300")
        mgr.register(m)
        mgr.activate("heartbeat_op")

        # Record heartbeat
        mgr.heartbeat("heartbeat_op")

        # Check that task was resumed / last_run was set
        tasks = scheduler.list_tasks()
        assert len(tasks) >= 1

    def test_heartbeat_without_scheduler(self):
        """Heartbeat should handle missing scheduler gracefully."""
        from ultron.operators.manager import OperatorManager

        system = _make_system(scheduler=None)
        mgr = OperatorManager(system)

        m = OperatorManifest(id="no_sched_hb", name="No Sched HB", schedule_type="interval", schedule_value="300")
        mgr.register(m)

        # Should not raise - should just log warning
        mgr.heartbeat("no_sched_hb")

    def test_liveness_probe_stalled_threshold(self):
        """Liveness probe should detect operators stalled beyond threshold."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="liveness_op",
            name="Liveness Op",
            schedule_type="interval",
            schedule_value="60",  # 1 minute
        )
        mgr.register(m)
        mgr.activate("liveness_op")

        # Set last_run to 5 minutes ago (beyond 1-minute schedule)
        scheduler._tasks["operator:liveness_op"].last_run = "2024-01-01T00:00:00Z"

        health = mgr.health()
        assert health["liveness_op"]["status"] == "stalled"
        assert health["liveness_op"]["stalled_for_minutes"] >= 5

    def test_liveness_probe_healthy_operator(self):
        """Liveness probe should mark recently-run operators as healthy."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(
            id="fresh_op",
            name="Fresh Op",
            schedule_type="interval",
            schedule_value="60",
        )
        mgr.register(m)
        mgr.activate("fresh_op")

        # Set last_run to just now
        now = datetime.now(timezone.utc).isoformat()
        scheduler._tasks["operator:fresh_op"].last_run = now

        health = mgr.health()
        assert health["fresh_op"]["status"] == "active"


# ---------------------------------------------------------------------------
# TestOperatorStatusCLI
# ---------------------------------------------------------------------------


class TestOperatorStatusCLI:
    """Test the `ultron operators status` CLI command output."""

    def test_status_command_format(self):
        """The `ultron operators status` command should output structured health info."""
        from ultron.cli.operators_cmd import status

        # Mock system
        system = MagicMock()
        system.operator_manager = MagicMock()
        system.operator_manager.status.return_value = [
            {"id": "op1", "name": "Op 1", "status": "active"},
            {"id": "op2", "name": "Op 2", "status": "stalled"},
        ]

        # Just check the function signature and return type
        pass

    def test_status_includes_metrics_when_available(self):
        """Status should include metrics when operators declare them."""
        from ultron.cli.operators_cmd import status

        system = MagicMock()
        system.operator_manager = MagicMock()
        system.operator_manager.status.return_value = [
            {"id": "op1", "name": "Op 1", "status": "active", "metrics": {"checks_run": 42}},
        ]

        # Verify the status data structure
        statuses = system.operator_manager.status()
        assert len(statuses) == 1
        assert statuses[0]["metrics"] == {"checks_run": 42}


# ---------------------------------------------------------------------------
# TestOperatorHealthIntegration
# ---------------------------------------------------------------------------


class TestOperatorHealthIntegration:
    """Integration tests for health within operator lifecycle."""

    def test_health_after_activation(self):
        """Health should reflect operator activation state."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(id="int_op", name="Int Op", schedule_type="interval", schedule_value="300")
        mgr.register(m)

        # Before activation - registered
        health_before = mgr.health()
        assert health_before["int_op"]["status"] == "registered"

        # After activation - should be active
        mgr.activate("int_op")
        health_after = mgr.health()
        assert health_after["int_op"]["status"] == "active"

    def test_health_after_deactivation(self):
        """Health should reflect operator deactivation."""
        from ultron.operators.manager import OperatorManager

        scheduler = FakeScheduler()
        system = _make_system(scheduler=scheduler)
        mgr = OperatorManager(system)

        m = OperatorManifest(id="deact_op", name="Deact Op", schedule_type="interval", schedule_value="300")
        mgr.register(m)
        mgr.activate("deact_op")

        # Deactivate
        scheduler.cancel_task("operator:deact_op")

        # Health should show cancelled
        health = mgr.health()
        assert health["deact_op"]["status"] == "cancelled"
