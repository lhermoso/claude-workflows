# Filled by a separately deployed caller whose source is not supplied here.
_entries = {}


def remember(key, value):
    _entries[key] = value


def recall(key):
    return _entries.get(key)
