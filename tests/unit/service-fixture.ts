import { serviceProfile } from '../../packages/contracts/src/service-configuration.ts';
/** createServiceWorker sends the chosen website before the first business message; a fake Worker ignores it. */
export function isServiceBootstrap(value: unknown): boolean {
  return (value as { kind?: unknown } | null)?.kind === 'service-bootstrap';
}
/** The generated C side of configureServiceNative: key order and a config area at `at` inside the module heap. */
export function serviceNative(at: number, capacity = 131072): Record<string, (...args: number[]) => number> {
  const keys = serviceProfile().nativeKeys;
  return { _service_config_pointer: () => at, _service_config_capacity: () => capacity, _service_config_count: () => keys.length,
    _service_config_key_word: (index, part) => Number.parseInt(keys[index!]!.slice(2 + part! * 6, 8 + part! * 6), 16), _service_config_apply: length => length! > 0 ? 1 : 0 };
}
