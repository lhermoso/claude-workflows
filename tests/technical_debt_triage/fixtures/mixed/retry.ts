export function retryDelay(waitMs?: number): number {
  return waitMs || 1000;
}
