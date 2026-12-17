import { getContentKindIcon } from '../icons';

describe('getContentKindIcon', () => {
  it.each([
    ['topic', 'topic'],
    ['video', 'video'],
    ['audio', 'audio'],
    ['slideshow', 'slideshow'],
    ['exercise', 'exercise'],
    ['document', 'document'],
    ['html5', 'html5'],
    ['h5p', 'html5'],
    ['zim', 'html5'],
  ])('maps %s to %s', (kind, icon) => {
    expect(getContentKindIcon(kind)).toBe(icon);
  });

  it('uses the empty-topic icon only when a topic is empty', () => {
    expect(getContentKindIcon('topic', true)).toBe('emptyTopic');
    expect(getContentKindIcon('h5p', true)).toBe('html5');
  });

  it.each(['missing', 'unsupported'])('throws when %s has no mapping', kind => {
    expect(() => getContentKindIcon(kind)).toThrow(`Icon not found for content kind: ${kind}`);
  });
});
