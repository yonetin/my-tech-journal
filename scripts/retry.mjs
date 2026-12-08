import { setTimeout } from 'node:timers/promises';

const delays = [2000, 5000];

export async function retryNetwork(operation, onRetry, wait = setTimeout) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!error.retryable || attempt >= delays.length) throw error;
      onRetry(attempt + 2);
      await wait(delays[attempt]);
    }
  }
}
