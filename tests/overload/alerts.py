"""Local OPS-008 receiver. Monotonic seconds, synthetic responders, no network or credentials."""
from dataclasses import asdict, dataclass
import json
import math

PRIMARY = "fixture-primary"
BACKUP = "fixture-backup"
ACK_SECONDS = 120  # Rehearsal interval only. Real deadlines need an approved rota.
WINDOWS = 5
LANES = {
    "http": {"GENERAL", "APPLY", "BOOKING", "CONTACT", "REFRESH", "LOGOUT"},
    "grpc": {"GENERAL", "MODERATION"},
}


def is_counter(value):
    # Actuator serializes COUNT as a double. A partial or invalid sample is unknown.
    return (type(value) is int or (type(value) is float and value.is_integer())) and value >= 0


@dataclass(frozen=True)
class Receipt:
    at: float
    incident: int
    signal: str
    action: str
    recipient: str


@dataclass
class Incident:
    number: int
    opened: float
    escalated: bool = False
    acknowledged: bool = False


class Receiver:
    """One incident per signal. Only an observation can resolve it, never a timeout."""

    def __init__(self, replicas=2):
        if type(replicas) is not int or replicas < 1:
            raise ValueError("Expected a positive replica count")
        self.replicas = replicas
        self.receipts = []
        self.active = {}
        self._sequence = 0
        self._now = 0
        self._last_ready = None
        self._series = {}

    def _deliver(self, signal, action, recipient):
        self.receipts.append(Receipt(self._now, self.active[signal].number, signal, action, recipient))

    def advance(self, now):
        if not math.isfinite(now) or now < self._now:
            raise ValueError("Use monotonic observation times")
        self._now = now
        for signal, incident in self.active.items():
            if not (incident.escalated or incident.acknowledged) and now - incident.opened >= ACK_SECONDS:
                self._deliver(signal, "escalated", BACKUP)
                incident.escalated = True

    def acknowledge(self, now, number, responder):
        self.advance(now)
        for signal, incident in self.active.items():
            if incident.number != number or incident.acknowledged:
                continue
            if responder == PRIMARY or (incident.escalated and responder == BACKUP):
                self._deliver(signal, "acknowledged", responder)
                incident.acknowledged = True
                return True
        return False

    def _observe(self, signal, firing):
        if firing and signal not in self.active:
            self._sequence += 1
            self.active[signal] = Incident(self._sequence, self._now)
            self._deliver(signal, "opened", PRIMARY)
        elif not firing and signal in self.active:
            self._deliver(signal, "recovered", PRIMARY)
            if self.active[signal].escalated:
                self._deliver(signal, "recovered", BACKUP)
            del self.active[signal]

    def readiness(self, now, responses):
        """Pass one /api/health status per expected replica, None for missing data."""
        self.advance(now)
        if self._last_ready == now:
            return
        self._last_ready = now
        if len(responses) == self.replicas and all(status in (200, 503) for status in responses):
            self._observe("zero-ready", all(status == 503 for status in responses))

    def rejections(self, now, lane, transport, counts):
        """One cumulative illamhelp.admission.rejected sample per minute and replica.

        Pass a mapping keyed by stable process identity. Missing, restarted or replaced
        processes break continuity. Never sum counters before detecting resets.
        """
        if lane not in LANES.get(transport, ()):
            raise ValueError("Unexpected admission labels")
        self.advance(now)
        key = (lane, transport)
        previous, baseline, streak = self._series.get(key, (None, {}, 0))
        if now == previous:
            return
        if len(counts) != self.replicas or not all(is_counter(n) for n in counts.values()):
            self._series[key] = (now, {}, 0)
            return
        if (previous is None or now - previous != 60 or counts.keys() != baseline.keys()
                or any(counts[p] < baseline[p] for p in counts)):
            self._series[key] = (now, dict(counts), 0)
            return
        streak = streak + 1 if any(counts[p] > baseline[p] for p in counts) else 0
        self._series[key] = (now, dict(counts), streak)
        if streak == 0 or streak >= WINDOWS:
            self._observe(f"rejected/{lane}/{transport}", streak >= WINDOWS)


def rehearse():
    receiver = Receiver()
    for minute in range(9):
        receiver.rejections(60 * minute, "APPLY", "http", {"first": min(minute, 7), "second": 0})
        if minute == 7:
            receiver.acknowledge(420, receiver.active["rejected/APPLY/http"].number, BACKUP)
    receiver.readiness(500, [503, 200])
    receiver.readiness(501, [503, 503])
    receiver.acknowledge(510, receiver.active["zero-ready"].number, PRIMARY)
    receiver.readiness(520, [200, 200])
    return [asdict(receipt) for receipt in receiver.receipts]


if __name__ == "__main__":
    print(json.dumps(rehearse(), indent=2))
