import { hexToQtiId } from '../itemIdentifier';

describe('hexToQtiId', () => {
  it.each([
    ['1234567890abcdef1234567890abcdef', 'KEjRWeJCrze8SNFZ4kKvN7w'],
    ['fedcba0987654321fedcba0987654321', 'K_ty6CYdlQyH-3LoJh2VDIQ'],
  ])('encodes %s as the server does', (hex, expected) => {
    expect(hexToQtiId(hex)).toBe(expected);
  });
});
