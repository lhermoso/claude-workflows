def reserve(stock, sku, quantity):
    if stock[sku] < quantity:
        raise ValueError("insufficient stock")
    stock[sku] -= quantity
    return stock[sku]
