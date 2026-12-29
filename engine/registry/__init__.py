"""OpenPool file-first directory. Importing it never starts a worker or contacts GitHub."""

from .api import make_public_app

__all__ = ["make_public_app"]
