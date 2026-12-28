"""Shortening text for previews."""


def truncate(text: str, limit: int) -> str:
    """Shorten `text` to `limit` characters, ending with an ellipsis when cut."""
    if len(text) <= limit:
        return text
    return text[:limit] + "…"
