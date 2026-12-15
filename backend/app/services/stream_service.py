"""In-process and Redis-ready live telemetry event broker for WebSocket/SSE streams."""

from __future__ import annotations

import asyncio
import contextlib
from collections import defaultdict
from typing import Any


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
            await queue.put(event)
