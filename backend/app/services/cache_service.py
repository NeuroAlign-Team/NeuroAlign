"""Redis cache, sliding-window rate limiter, and queue with in-memory fallback."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from redis.asyncio import Redis
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)

REPORT_QUEUE_STREAM = "neuroalign:jobs:reports"
MAX_MEMORY_KEYS = 10_000
REDIS_CIRCUIT_BREAKER_SECONDS = 10.0


@dataclass
class RateLimitResult:
    """Outcome of a sliding-window rate-limit check."""

    allowed: bool
    remaining: int
    retry_after_seconds: int


class CacheService:
    """Redis-backed cache, sliding-window limiter, and async job broker."""

    def __init__(self, redis_client: Redis | None = None, default_ttl: int = 300) -> None:
        self._redis = redis_client
        self._default_ttl = default_ttl
        self._memory_kv: dict[str, tuple[float, str]] = {}
        self._memory_windows: dict[str, list[int]] = defaultdict(list)
        self._memory_queue: list[str] = []
        self._redis_backoff_until: float = 0.0

    @property
    def backend_name(self) -> str:
        """Report active cache backend ('redis' or 'memory')."""
        return "redis" if self._redis is not None else "memory"

    def _redis_available(self) -> bool:
        return self._redis is not None and time.monotonic() >= self._redis_backoff_until

    def _trip_redis_circuit(self, action: str, exc: RedisError) -> None:
        now = time.monotonic()
        if now >= self._redis_backoff_until:
            logger.warning(
                "Redis %s failed (%s); falling back to memory for %ss",
                action,
                type(exc).__name__,
                REDIS_CIRCUIT_BREAKER_SECONDS,
            )
        self._redis_backoff_until = now + REDIS_CIRCUIT_BREAKER_SECONDS

    async def ping(self) -> bool:
        """Return True when Redis responds cleanly."""
        if self._redis is None:
            return False
        try:
            ok = bool(await self._redis.ping())
            if ok:
                self._redis_backoff_until = 0.0
            return ok
        except RedisError as exc:
            self._trip_redis_circuit("ping", exc)
            return False

    async def close(self) -> None:
        """Close underlying Redis connection if configured."""
        if self._redis is not None:
            with contextlib.suppress(Exception):
                await self._redis.aclose()

    def _evict_if_expired(self, key: str) -> None:
        entry = self._memory_kv.get(key)
        if entry is not None and entry[0] <= time.monotonic():
            self._memory_kv.pop(key, None)

    def _prune_memory_stores(self, cutoff_ms: int | None = None) -> None:
        now = time.monotonic()
        if len(self._memory_kv) >= MAX_MEMORY_KEYS:
            expired = [k for k, (exp, _) in self._memory_kv.items() if exp <= now]
            for k in expired:
                self._memory_kv.pop(k, None)
            if len(self._memory_kv) >= MAX_MEMORY_KEYS:
                oldest = next(iter(self._memory_kv))
                self._memory_kv.pop(oldest, None)
        if cutoff_ms is not None and len(self._memory_windows) >= MAX_MEMORY_KEYS:
            stale = [
                k for k, vals in self._memory_windows.items() if not vals or vals[-1] <= cutoff_ms
            ]
            for k in stale:
                self._memory_windows.pop(k, None)
            while len(self._memory_windows) >= MAX_MEMORY_KEYS:
                self._memory_windows.pop(next(iter(self._memory_windows)), None)

    async def get_json(self, key: str) -> Any | None:
        """Read and parse JSON payload from cache."""
        if self._redis_available():
            try:
                raw = await self._redis.get(key)
                return json.loads(raw) if raw else None
            except RedisError as exc:
                self._trip_redis_circuit("get", exc)
            except json.JSONDecodeError:
                pass
        self._evict_if_expired(key)
        entry = self._memory_kv.get(key)
        if not entry:
            return None
        try:
            return json.loads(entry[1])
        except json.JSONDecodeError:
            return None

    async def set_json(self, key: str, value: Any, ttl_seconds: int | None = None) -> None:
        """Serialize value to JSON and store with an explicit TTL."""
        ttl = max(1, ttl_seconds or self._default_ttl)
        serialized = json.dumps(value)
        if self._redis_available():
            try:
                await self._redis.setex(key, ttl, serialized)
                return
            except RedisError as exc:
                self._trip_redis_circuit("set", exc)
        self._prune_memory_stores()
        self._memory_kv[key] = (time.monotonic() + ttl, serialized)

    async def delete_keys(self, *keys: str) -> None:
        """Delete one or more cache keys."""
        clean_keys = [k for k in keys if k]
        if not clean_keys:
            return
        if self._redis_available():
            try:
                await self._redis.delete(*clean_keys)
            except RedisError as exc:
                self._trip_redis_circuit("delete", exc)
        for key in clean_keys:
            self._memory_kv.pop(key, None)

    async def allow_request(
        self,
        subject: str,
        limit: int = 120,
        window_seconds: int = 60,
    ) -> RateLimitResult:
        """Enforce atomic sliding-window rate limiting."""
        now_ms = int(time.time() * 1000)
        window_ms = window_seconds * 1000
        cutoff_ms = now_ms - window_ms
        key = f"neuroalign:ratelimit:{subject}"

        if self._redis_available():
            try:
                seq = await self._redis.incr(f"{key}:seq")
                member = f"{now_ms}-{seq}"
                async with self._redis.pipeline(transaction=True) as pipe:
                    pipe.zremrangebyscore(key, 0, cutoff_ms)
                    pipe.zcard(key)
                    pipe.zadd(key, {member: now_ms})
                    pipe.expire(key, window_seconds)
                    pipe.expire(f"{key}:seq", window_seconds)
                    _, current_count, _, _, _ = await pipe.execute()
                allowed = int(current_count) < limit
                remaining = max(0, limit - int(current_count) - (1 if allowed else 0))
                if not allowed:
                    await self._redis.zrem(key, member)
                return RateLimitResult(
                    allowed=allowed,
                    remaining=remaining,
                    retry_after_seconds=0 if allowed else window_seconds,
                )
            except RedisError as exc:
                self._trip_redis_circuit("ratelimit", exc)

        self._prune_memory_stores(cutoff_ms=cutoff_ms)
        timestamps = [ts for ts in self._memory_windows.get(key, ()) if ts > cutoff_ms]
        allowed = len(timestamps) < limit
        if allowed:
            timestamps.append(now_ms)
        if timestamps:
            self._memory_windows[key] = timestamps
        else:
            self._memory_windows.pop(key, None)
        remaining = max(0, limit - len(timestamps))
        return RateLimitResult(
            allowed=allowed,
            remaining=remaining,
            retry_after_seconds=0 if allowed else window_seconds,
        )

    async def enqueue_report_job(self, job_id: str) -> None:
        """Push a report job identifier onto the Redis stream or local queue."""
        if self._redis_available():
            try:
                await self._redis.xadd(REPORT_QUEUE_STREAM, {"job_id": job_id}, maxlen=5000)
                return
            except RedisError as exc:
                self._trip_redis_circuit("xadd", exc)
        if len(self._memory_queue) < MAX_MEMORY_KEYS:
            self._memory_queue.append(job_id)

    async def pop_report_jobs(self, count: int = 10) -> list[str]:
        """Pop queued report job IDs for worker execution."""
        if self._redis_available():
            try:
                entries = await self._redis.xrange(REPORT_QUEUE_STREAM, count=count)
                job_ids: list[str] = []
                entry_ids: list[str] = []
                for entry_id, data in entries:
                    entry_ids.append(entry_id)
                    job_id = data.get("job_id")
                    if job_id:
                        job_ids.append(str(job_id))
                if entry_ids:
                    await self._redis.xdel(REPORT_QUEUE_STREAM, *entry_ids)
                return job_ids
            except RedisError as exc:
                self._trip_redis_circuit("xrange", exc)
        batch = self._memory_queue[:count]
        self._memory_queue = self._memory_queue[count:]
        return batch


class StreamBroker:
    """Broadcasts live session telemetry frames/rep events to subscribed listeners."""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def subscribe(self, channel: str) -> asyncio.Queue[dict[str, Any]]:
        """Register a listener queue for a session channel."""
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        self._subscribers[channel].add(queue)
        return queue

    def unsubscribe(self, channel: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        """Remove a listener queue when the client disconnects."""
        listeners = self._subscribers.get(channel)
        if not listeners:
            return
        listeners.discard(queue)
        if not listeners:
            self._subscribers.pop(channel, None)

    async def publish(self, channel: str, event: dict[str, Any]) -> None:
        """Broadcast an event to active subscribers without blocking slow readers."""
        for queue in list(self._subscribers.get(channel, ())):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)
