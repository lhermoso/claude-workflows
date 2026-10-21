type Item = { sku: string };
// @ts-expect-error: this negative type test verifies that a SKU must be text.
const invalid: Item = { sku: 42 };
export {};
