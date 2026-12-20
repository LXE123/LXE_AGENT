"""Report only observed state. The CLI retains these fields even on worker timeout."""

from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True)
class Progress:
    emit: Callable[[dict], None] | None = None

    def __call__(self, stage: str, message: str, **facts) -> None:
        if self.emit is not None:
            self.emit({"stage": stage, "message": message, **facts})
