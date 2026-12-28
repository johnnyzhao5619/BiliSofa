import { hmac, sha256 } from '../../../../packages/media/src/smb-crypto.ts';
const NAME = 'bilisofa.pin.v1', FREE_TRIES = 5, WAIT_MS = 60000;
interface Kept { salt: number[]; hash: string; wrong: number; until: number }
/** ADR-129: the four digits before private folders and at the way out of kids mode. Only a salted hash is kept, and guessing soon gets slow, also after a restart.
 * It keeps people in front of the TV out; whoever can read the TV's storage could try all 10,000. */
export class Pin {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, private readonly now: () => number = Date.now) {}
  private read(): Kept | undefined {
    try { const v = JSON.parse(this.storage!.getItem(NAME)!) as Partial<Kept> | null; return v && Array.isArray(v.salt) && typeof v.hash === 'string' ? { salt: v.salt, hash: v.hash, wrong: Number(v.wrong) || 0, until: Number(v.until) || 0 } : undefined; } catch { return undefined; }
  }
  private write(value: Kept): boolean { try { this.storage!.setItem(NAME, JSON.stringify(value)); return true; } catch { return false; } }
  private hash(pin: string, salt: number[]): string { return [...hmac(sha256, Uint8Array.from(salt), Uint8Array.from(pin, c => c.charCodeAt(0)))].join(); }
  get known(): boolean { return !!this.read(); }
  set(pin: string): boolean { if (!/^\d{4}$/.test(pin)) return false; const salt = [...crypto.getRandomValues(new Uint8Array(16))]; return this.write({ salt, hash: this.hash(pin, salt), wrong: 0, until: 0 }); }
  /** Until the next try, never longer than one wait even when the TV's clock was changed. */
  waitMs(): number { return Math.min(WAIT_MS, Math.max(0, (this.read()?.until ?? 0) - this.now())); }
  check(pin: string): boolean {
    const kept = this.read(); if (!kept || this.waitMs()) return false; const right = this.hash(pin, kept.salt) === kept.hash, wrong = right ? 0 : kept.wrong + 1;
    this.write({ ...kept, wrong, until: wrong >= FREE_TRIES ? this.now() + WAIT_MS : 0 }); return right;
  }
}
export function pinLock(): Pin { try { return new Pin(globalThis.localStorage); } catch { return new Pin(undefined); } }
