"""URL slugs."""
import re


def slugify(text: str) -> str:
    """Return a lowercase, hyphen-separated slug of `text`."""
    return re.sub(r"[^a-z0-9]+", "-", text.lower())
