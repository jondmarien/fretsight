import pytest

from fretsight_worker.evaluation.harte import to_harte


@pytest.mark.parametrize(
    ("symbol", "harte"),
    [("C", "C:maj"), ("F#m7", "F#:min7"), ("Bb/D", "Bb:maj"), ("N.C.", "N"), ("Cweird", "X")],
)
def test_to_harte(symbol: str, harte: str) -> None:
    assert to_harte(symbol) == harte
