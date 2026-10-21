from inventory import reserve


def reserve_http(stock, body):
    return reserve(stock, body["sku"], body["quantity"])


def reserve_job(stock, payload):
    return reserve(stock, payload["sku"], payload["quantity"])
