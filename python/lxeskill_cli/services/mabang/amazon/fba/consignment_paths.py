from __future__ import annotations

from pathlib import Path

from shared.datasets import dataset_dir
from shared.filesystem import ensure_dir


def resolve_wms_consignment_dir(*, create: bool = False) -> Path:
    path = dataset_dir("fba_wms_consignment")
    return ensure_dir(path) if create else path
