"""Keep Amazon artifact locations with the installed Skill."""
from pathlib import Path

from shared.datasets import load_datasets
from shared.workspace import artifact_root

CATALOG = Path(__file__).with_name("catalog.json")


def dataset_dir(dataset_id: str, *parts: str) -> Path:
    return artifact_root().joinpath(load_datasets(CATALOG)[dataset_id].dir, *parts)
