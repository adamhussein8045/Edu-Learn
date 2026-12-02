import { createHash, randomInt } from 'node:crypto';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Exclude confusing I/O if desired, or all 26? Wait: prompt says 3 English letters followed by 4 digits
const ALL_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const FRIENDSHIP_CODE_REGEX = /^[A-Z]{3}[0-9]{4}$/;

export function isValidFriendshipCode(code: string): boolean {
  return FRIENDSHIP_CODE_REGEX.test(code.trim().toUpperCase());
}

export function normalizeFriendshipCode(code: string): string {
  return code.trim().toUpperCase();
}

export function generateFriendshipCode(): string {
  let letters = '';
  for (let i = 0; i < 3; i++) {
    letters += ALL_LETTERS[randomInt(0, ALL_LETTERS.length)];
  }
  let digits = '';
  for (let i = 0; i < 4; i++) {
    digits += String(randomInt(0, 10));
  }
  return `${letters}${digits}`;
}

export function hashFriendshipCode(code: string, pepper = ''): string {
  const normalized = normalizeFriendshipCode(code);
  return createHash('sha256').update(`${pepper}:${normalized}`).digest('hex');
}

export function maskFriendshipCode(code: string): string {
  if (!isValidFriendshipCode(code)) return '*******';
  return `${code.slice(0, 2)}*${code.slice(3, 5)}**`;
}
