"""Plucksight audio analysis worker."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("fretsight-worker")
except PackageNotFoundError:  # running from a plain source folder
    __version__ = "0.0.0"
