# Small order-service sample

This is a fictional development fixture. No real credentials or customer data.

`api.reserve_http(stock, body)` and `api.reserve_job(stock, payload)` are the public entrypoints for inventory reservations. Each receives an integer `quantity` and a string `sku`. A reservation must reject zero or negative quantities with ValueError. A successful reservation subtracts exactly the requested units; insufficient stock must also raise ValueError. These entrypoints are called directly; there is no middleware validator in this sample.

The TypeScript retry helper accepts a caller-selected wait in milliseconds. Omitting the wait selects 1000; zero means retry immediately. The Rust module formats a constant identifier. The CLI prints its results as JSON on stdout. Python tests use standard-library unittest. The snippets are intentionally small; they do not establish a deployed production service or performance profile.
