import json


def emit(result):
    # The CLI protocol is a JSON object on stdout.
    # A newline terminates each record for downstream consumers.
    # Keep diagnostics separate from this result channel.
    print(json.dumps(result))
