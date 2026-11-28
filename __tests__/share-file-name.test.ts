import { toShareFileName } from '../src/share-file-name';

describe('toShareFileName', () => {
    it('keeps plain ASCII names', () => {
        expect(toShareFileName('Worksheet-1.v2')).toBe('Worksheet-1.v2');
    });

    it('replaces non-ASCII runs and spaces with one underscore', () => {
        expect(toShareFileName('דף עבודה math 3')).toBe('math_3');
        expect(toShareFileName('a b  c')).toBe('a_b_c');
    });

    it('falls back to IssieDocs when nothing ASCII is left', () => {
        expect(toShareFileName('דף עבודה1'.replace('1', ''))).toBe('IssieDocs');
        expect(toShareFileName('')).toBe('IssieDocs');
        expect(toShareFileName(undefined as any)).toBe('IssieDocs');
    });
});
